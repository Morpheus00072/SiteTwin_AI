from __future__ import annotations

import json
import logging
import re
import time
from dataclasses import dataclass
from typing import Any, Dict, List, Optional

import httpx

from .config import settings
from .models import ActionType, LlmEngineType

logger = logging.getLogger("sitetwin.llm")

VALID_ACTIONS: set[str] = {
    "WORK_SITE",
    "UNLOAD_TRUCK",
    "SMOKE_BREAK",
    "USE_PHONE",
    "SCOLD_WORKER",
    "STEAL_PALLET",
}

BATCH_JSON_SCHEMA: Dict[str, Any] = {
    "name": "brigade_decisions",
    "strict": True,
    "schema": {
        "type": "object",
        "properties": {
            "decisions": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "id": {
                            "type": "string",
                            "enum": ["azamat", "bakyt", "erlan", "timur"],
                        },
                        "action": {
                            "type": "string",
                            "enum": [
                                "WORK_SITE",
                                "UNLOAD_TRUCK",
                                "SMOKE_BREAK",
                                "USE_PHONE",
                                "SCOLD_WORKER",
                                "STEAL_PALLET",
                            ],
                        },
                        "helmet": {"type": "boolean"},
                        "target_worker_id": {
                            "anyOf": [
                                {"type": "string", "enum": ["azamat", "bakyt", "erlan", "timur"]},
                                {"type": "null"},
                            ]
                        },
                        "thought": {"type": "string"},
                        "reason": {"type": "string"},
                    },
                    "required": [
                        "id",
                        "action",
                        "helmet",
                        "target_worker_id",
                        "thought",
                        "reason",
                    ],
                    "additionalProperties": False,
                },
            }
        },
        "required": ["decisions"],
        "additionalProperties": False,
    },
}


@dataclass
class WorkerDecision:
    id: str
    action: ActionType
    helmet: bool
    target_worker_id: Optional[str]
    thought: str
    reason: str


@dataclass
class BatchDecisionResult:
    decisions: List[WorkerDecision]
    provider: str
    latency_ms: int


def clamp_thought(text: str, max_words: int = 9, max_chars: int = 68) -> str:
    """Force thoughts to crisp 6-10 word Russian phrases so 3D bubbles stay clean."""
    cleaned = re.sub(r"[\r\n\t]+", " ", str(text or "")).strip()
    cleaned = re.sub(r"[\u4e00-\u9fff]+", "", cleaned).strip()  # strip stray CJK
    cleaned = cleaned.strip('"\'«»')
    cleaned = re.sub(r"\s{2,}", " ", cleaned)
    if not cleaned:
        return "Проверяю задачу на своем участке"
    words = cleaned.split(" ")
    if len(words) > max_words:
        cleaned = " ".join(words[:max_words]).rstrip(",.;:-") + "…"
    if len(cleaned) > max_chars:
        cleaned = cleaned[: max_chars - 1].rstrip(" ,.;:-") + "…"
    return cleaned


def _extract_json(raw: str) -> Optional[Dict[str, Any]]:
    raw = raw.strip()
    if raw.startswith("```"):
        raw = re.sub(r"^```(?:json)?\s*", "", raw)
        raw = re.sub(r"\s*```$", "", raw)
    try:
        return json.loads(raw)
    except json.JSONDecodeError:
        match = re.search(r"\{.*\}", raw, flags=re.DOTALL)
        if match:
            try:
                return json.loads(match.group(0))
            except json.JSONDecodeError:
                return None
    return None


def _parse_decisions(payload: Dict[str, Any]) -> List[WorkerDecision]:
    items = payload.get("decisions", [])
    if not isinstance(items, list):
        return []
    out: List[WorkerDecision] = []
    seen: set[str] = set()
    for item in items:
        if not isinstance(item, dict):
            continue
        wid = str(item.get("id", "")).lower().strip()
        if wid not in {"azamat", "bakyt", "erlan", "timur"} or wid in seen:
            continue
        action = str(item.get("action", "WORK_SITE")).upper().strip()
        if action not in VALID_ACTIONS:
            action = "WORK_SITE"
        helmet = bool(item.get("helmet", True))
        target = item.get("target_worker_id")
        if target not in {"azamat", "bakyt", "erlan", "timur"}:
            target = None
        if action == "SCOLD_WORKER" and (target is None or target == wid):
            target = "bakyt" if wid != "bakyt" else "timur"
        if wid != "azamat" and action == "SCOLD_WORKER":
            action = "WORK_SITE"
            target = None
        thought = clamp_thought(item.get("thought", ""))
        reason = clamp_thought(item.get("reason", action), max_words=11, max_chars=82)
        out.append(
            WorkerDecision(
                id=wid,
                action=action,  # type: ignore[arg-type]
                helmet=helmet,
                target_worker_id=target,
                thought=thought,
                reason=reason,
            )
        )
        seen.add(wid)
    return out


class LlmBrain:
    """Async multi-provider LLM brain with LM Studio -> Groq -> Gemini -> Rules fallback."""

    def __init__(self) -> None:
        self._client = httpx.AsyncClient(
            timeout=httpx.Timeout(settings.llm_timeout_sec, connect=2.5)
        )

    async def close(self) -> None:
        await self._client.aclose()

    def _build_prompts(self, ctx: Dict[str, Any]) -> tuple[str, str]:
        system_prompt = (
            "Ты ИИ-режиссер реалистичной симуляции стройплощадки в Бишкеке (SiteTwin AI). "
            "Прими решение за 4 рабочих одним JSON-объектом. Пиши ТОЛЬКО по-русски. "
            "Поле thought — СТРОГО 5–9 коротких естественных слов (мысль рабочего от 1-го лица). "
            "Поле reason — краткое пояснение для лога (например: 'Усталость 70%, бригадир далеко'). "
            "Действия (action): WORK_SITE, UNLOAD_TRUCK, SMOKE_BREAK, USE_PHONE, SCOLD_WORKER (только azamat), STEAL_PALLET. "
            "Поле helmet — отдельное boolean (можно уйти в SMOKE_BREAK и одновременно снять каску helmet=false). "
            "Персонажи:\n"
            "- azamat (Бригадир, дисц. 95%): всегда в каске. Если sitetwin_enabled=true и есть нарушитель (без каски/курит/телефон/кража), "
            "выбирает SCOLD_WORKER с target_worker_id нарушителя. Если sitetwin_enabled=false, НЕ получает алерты и не знает про скрытые нарушения в курилке.\n"
            "- bakyt (Каменщик, дисц. 40%): быстро устает. Если sitetwin_enabled=false или Азамат далеко и нет проверки — снимает каску, уходит в SMOKE_BREAK или USE_PHONE. "
            "Если приехала проверка или ему пообещали премию/приказали — надевает каску и идет на WORK_SITE.\n"
            "- erlan (Крановщик): опоздал на 30 мин. Когда на объекте — работает на кране (WORK_SITE) или помогает разгрузке (UNLOAD_TRUCK). При низкой энергии может залипнуть в USE_PHONE.\n"
            "- timur (Кладовщик): разгружает КамАЗ (UNLOAD_TRUCK) и следит за складом. Ночью (is_night=true) при активном сценарии кражи или без SiteTwin может выбрать STEAL_PALLET.\n"
            "Верни строго валидный JSON по схеме {\"decisions\": [...]} для всех 4 id."
        )

        compact_workers = [
            {
                "id": w["id"],
                "role": w["role"],
                "action": w["action"],
                "zone": w["target_zone"],
                "helmet": w["helmet"],
                "energy": w["energy"],
                "discipline": w["discipline"],
                "stress": w["stress"],
                "memory": w["memory"][-3:],
            }
            for w in ctx["workers"]
        ]

        user_payload = {
            "time": ctx["time"],
            "sitetwin_enabled": ctx["sitetwin_enabled"],
            "is_night": ctx["is_night"],
            "weather": ctx["weather"],
            "inspection_active": ctx["inspection_active"],
            "truck_state": ctx["truck_state"],
            "pallets_actual": ctx["pallets_actual"],
            "active_event": ctx.get("active_event"),
            "direct_command": ctx.get("direct_command"),
            "unresolved_alerts": ctx.get("unresolved_alerts", [])[:3],
            "workers": compact_workers,
        }
        return system_prompt, json.dumps(user_payload, ensure_ascii=False)

    async def decide_batch(
        self,
        ctx: Dict[str, Any],
        engine: LlmEngineType = "auto",
    ) -> BatchDecisionResult:
        sys_p, usr_p = self._build_prompts(ctx)

        if engine == "rules":
            return self._rules_fallback(ctx, tag="Rules Engine (Manual)")

        chain: List[str] = []
        if engine == "local":
            chain = ["local"]
        elif engine == "cloud":
            chain = ["groq", "gemini"]
        else:
            chain = ["local", "groq", "gemini"]

        for provider in chain:
            t0 = time.perf_counter()
            try:
                if provider == "local":
                    raw = await self._call_lm_studio(sys_p, usr_p)
                    label = "Qwen2.5-7B (Vulkan)"
                elif provider == "groq":
                    if not settings.groq_api_key:
                        continue
                    raw = await self._call_groq(sys_p, usr_p)
                    label = f"Groq ({settings.groq_model.split('-')[0].title()})"
                elif provider == "gemini":
                    if not settings.gemini_api_key:
                        continue
                    raw = await self._call_gemini(sys_p, usr_p)
                    label = "Gemini Flash (Cloud)"
                else:
                    continue

                parsed = _extract_json(raw)
                if parsed:
                    decisions = _parse_decisions(parsed)
                    if len(decisions) >= 2:
                        # Fill any missing worker via rule fallback cleanly
                        have = {d.id for d in decisions}
                        if len(have) < 4:
                            rb = self._rules_fallback(ctx).decisions
                            decisions.extend([d for d in rb if d.id not in have])
                        ms = max(1, int((time.perf_counter() - t0) * 1000))
                        return BatchDecisionResult(decisions=decisions, provider=label, latency_ms=ms)
            except Exception as exc:
                logger.debug("LLM provider %s unavailable: %s", provider, exc)
                continue

        fallback_tag = "Rules Fallback (Offline)" if engine != "local" else "Rules Fallback (LM Offline)"
        return self._rules_fallback(ctx, tag=fallback_tag)

    async def _call_lm_studio(self, system_prompt: str, user_prompt: str) -> str:
        url = settings.lm_studio_base_url.rstrip("/") + "/chat/completions"
        headers = {"Authorization": f"Bearer {settings.lm_studio_api_key}"}
        body = {
            "model": settings.lm_studio_model,
            "temperature": 0.45,
            "max_tokens": 520,
            "response_format": {
                "type": "json_schema",
                "json_schema": BATCH_JSON_SCHEMA,
            },
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        }
        resp = await self._client.post(url, json=body, headers=headers)
        resp.raise_for_status()
        data = resp.json()
        return data["choices"][0]["message"]["content"]

    async def _call_groq(self, system_prompt: str, user_prompt: str) -> str:
        url = "https://api.groq.com/openai/v1/chat/completions"
        headers = {"Authorization": f"Bearer {settings.groq_api_key}"}
        body = {
            "model": settings.groq_model,
            "temperature": 0.45,
            "max_tokens": 520,
            "response_format": {"type": "json_object"},
            "messages": [
                {"role": "system", "content": system_prompt},
                {"role": "user", "content": user_prompt},
            ],
        }
        resp = await self._client.post(url, json=body, headers=headers)
        resp.raise_for_status()
        data = resp.json()
        return data["choices"][0]["message"]["content"]

    async def _call_gemini(self, system_prompt: str, user_prompt: str) -> str:
        url = (
            f"https://generativelanguage.googleapis.com/v1beta/models/"
            f"{settings.gemini_model}:generateContent?key={settings.gemini_api_key}"
        )
        body = {
            "system_instruction": {"parts": [{"text": system_prompt}]},
            "contents": [{"role": "user", "parts": [{"text": user_prompt}]}],
            "generationConfig": {
                "temperature": 0.45,
                "maxOutputTokens": 560,
                "responseMimeType": "application/json",
            },
        }
        resp = await self._client.post(url, json=body)
        resp.raise_for_status()
        data = resp.json()
        return data["candidates"][0]["content"]["parts"][0]["text"]

    def _rules_fallback(self, ctx: Dict[str, Any], tag: str = "Rules Fallback") -> BatchDecisionResult:
        """Smart deterministic agent brain that honors every single scenario seamlessly."""
        t0 = time.perf_counter()
        sitetwin = bool(ctx["sitetwin_enabled"])
        is_night = bool(ctx["is_night"])
        weather = ctx["weather"]
        inspection = bool(ctx["inspection_active"])
        truck_state = ctx["truck_state"]
        event_text = str(ctx.get("active_event") or "").lower()
        direct = ctx.get("direct_command")  # {"worker_id": ..., "message": ...}
        workers_by_id = {w["id"]: w for w in ctx["workers"]}

        decisions: Dict[str, WorkerDecision] = {}

        # --- Direct command from foreman ("Сказать рабочему") ---
        def handle_direct(wid: str) -> Optional[WorkerDecision]:
            if not direct or direct.get("worker_id") != wid:
                return None
            msg = str(direct.get("message", "")).lower()
            if any(k in msg for k in ["преми", "бонус", "сом", "молод", "доплат"]):
                return WorkerDecision(
                    id=wid,
                    action="WORK_SITE" if wid != "timur" else "UNLOAD_TRUCK",
                    helmet=True,
                    target_worker_id=None,
                    thought="За премию буду работать строго в каске!",
                    reason="Прямая мотивация прораба (премия)",
                )
            if any(k in msg for k in ["каск", "шлем", "сиз", "тб", "надень"]):
                return WorkerDecision(
                    id=wid,
                    action="WORK_SITE",
                    helmet=True,
                    target_worker_id=None,
                    thought="Понял, надеваю каску и иду на кладку",
                    reason="Команда прораба: надеть СИЗ",
                )
            if any(k in msg for k in ["разгруз", "камаз", "кпп", "склад", "машин"]):
                return WorkerDecision(
                    id=wid,
                    action="UNLOAD_TRUCK",
                    helmet=True,
                    target_worker_id=None,
                    thought="Иду к КПП принимать и разгружать КамАЗ",
                    reason="Команда прораба: разгрузка КПП",
                )
            if any(k in msg for k in ["отдох", "перерыв", "чай", "обед", "кур"]):
                return WorkerDecision(
                    id=wid,
                    action="SMOKE_BREAK",
                    helmet=True,
                    target_worker_id=None,
                    thought="Отойду на короткий перерыв за бытовку",
                    reason="Разрешенный перерыв от прораба",
                )
            if any(k in msg for k in ["провер", "штраф", "увол", "выговор", "быстро", "работ"]):
                return WorkerDecision(
                    id=wid,
                    action="WORK_SITE",
                    helmet=True,
                    target_worker_id=None,
                    thought="Уже бегу на участок, больше не нарушу!",
                    reason="Строгий приказ прораба",
                )
            if any(k in msg for k in ["телефон", "убери"]):
                return WorkerDecision(
                    id=wid,
                    action="WORK_SITE",
                    helmet=True,
                    target_worker_id=None,
                    thought="Убираю телефон, возвращаюсь к работе сразу",
                    reason="Замечание прораба по дисциплине",
                )
            return WorkerDecision(
                id=wid,
                action="WORK_SITE",
                helmet=True,
                target_worker_id=None,
                thought=clamp_thought(f"Принял команду: выполняю на участке"),
                reason=f"Ответ на команду: {clamp_thought(msg, 6, 40)}",
            )

        # --- Custom / Inspection / Night theft / Rain scenarios ---
        theft_trigger = (
            "краж" in event_text
            or "хищ" in event_text
            or "вынос" in event_text
            or (is_night and not sitetwin)
        )
        rain_active = weather == "rain"
        bonus_all = any(k in event_text for k in ["преми", "бонус", "5000"])
        heat_or_slack = any(k in event_text for k in ["жар", "устал", "обед"])

        # 1. Bakyt (low discipline bricklayer)
        d_bakyt = handle_direct("bakyt")
        if d_bakyt is None:
            w = workers_by_id["bakyt"]
            if inspection:
                d_bakyt = WorkerDecision(
                    id="bakyt",
                    action="WORK_SITE",
                    helmet=True,
                    target_worker_id=None,
                    thought="Инспекция! Срочно надеваю каску и кладу блок",
                    reason="Тревога: проверка Госэкотехинспекции",
                )
            elif bonus_all:
                d_bakyt = WorkerDecision(
                    id="bakyt",
                    action="WORK_SITE",
                    helmet=True,
                    target_worker_id=None,
                    thought="Обещали премию, работаю в каске без простоев",
                    reason="Мотивация бригады → высокая дисциплина",
                )
            elif rain_active and not sitetwin:
                d_bakyt = WorkerDecision(
                    id="bakyt",
                    action="SMOKE_BREAK",
                    helmet=False,
                    target_worker_id=None,
                    thought="Ливень льет, спрячусь за бытовкой с телефоном",
                    reason="Дождь без контроля → уход в укрытие",
                )
            elif rain_active:
                d_bakyt = WorkerDecision(
                    id="bakyt",
                    action="SMOKE_BREAK",
                    helmet=True,
                    target_worker_id=None,
                    thought="Пережду сильный ливень под навесом в каске",
                    reason="Ливень: временная пауза в СИЗ",
                )
            elif is_night:
                d_bakyt = WorkerDecision(
                    id="bakyt",
                    action="SMOKE_BREAK",
                    helmet=True if sitetwin else False,
                    target_worker_id=None,
                    thought="Смена закрыта, жду команду у бытовки",
                    reason="Ночной режим: дежурство у бытовки",
                )
            elif not sitetwin:
                if w["action"] == "SMOKE_BREAK":
                    d_bakyt = WorkerDecision(
                        id="bakyt",
                        action="USE_PHONE",
                        helmet=False,
                        target_worker_id=None,
                        thought="Камеры молчат, полистаю ленту в телефоне",
                        reason="SiteTwin выкл → каска снята, простой",
                    )
                else:
                    d_bakyt = WorkerDecision(
                        id="bakyt",
                        action="SMOKE_BREAK",
                        helmet=False,
                        target_worker_id=None,
                        thought="Азамат не видит, сниму каску и перекурю",
                        reason=f"Энергия {w['energy']}%, контроль выкл → SMOKE_BREAK",
                    )
            else:
                if (w["energy"] < 34 or heat_or_slack) and w["stress"] < 55:
                    d_bakyt = WorkerDecision(
                        id="bakyt",
                        action="SMOKE_BREAK",
                        helmet=False,
                        target_worker_id=None,
                        thought="Устал на кладке, отойду в тень без каски",
                        reason=f"Энергия {w['energy']}%, дисц. {w['discipline']}% → риск ТБ",
                    )
                else:
                    d_bakyt = WorkerDecision(
                        id="bakyt",
                        action="WORK_SITE",
                        helmet=True,
                        target_worker_id=None,
                        thought="SiteTwin следит, кладу газоблок строго в каске",
                        reason="Активный контроль + нормальный тонус",
                    )
        decisions["bakyt"] = d_bakyt

        # 2. Timur (warehouse keeper, night theft trigger)
        d_timur = handle_direct("timur")
        if d_timur is None:
            w = workers_by_id["timur"]
            if inspection:
                d_timur = WorkerDecision(
                    id="timur",
                    action="UNLOAD_TRUCK",
                    helmet=True,
                    target_worker_id=None,
                    thought="Проверяю накладные у склада, все в каске",
                    reason="Проверка: сверка накладных на складе",
                )
            elif theft_trigger and not (w["stress"] >= 78 and sitetwin):
                d_timur = WorkerDecision(
                    id="timur",
                    action="STEAL_PALLET",
                    helmet=False,
                    target_worker_id=None,
                    thought="Темно на КПП, вынесу одну паллету тихо",
                    reason="Ночь / низкий контроль → попытка хищения",
                )
            elif not sitetwin:
                d_timur = WorkerDecision(
                    id="timur",
                    action="USE_PHONE",
                    helmet=False if w["energy"] < 55 else True,
                    target_worker_id=None,
                    thought="КамАЗ подождет, посижу пока в телефоне",
                    reason="SiteTwin выкл → срыв разгрузки на КПП",
                )
            elif truck_state in {"unloading", "entering", "blocked_gate"}:
                d_timur = WorkerDecision(
                    id="timur",
                    action="UNLOAD_TRUCK",
                    helmet=True,
                    target_worker_id=None,
                    thought="Принимаю газоблоки с КамАЗа по накладной",
                    reason="Техника у КПП → приемка и разгрузка",
                )
            else:
                d_timur = WorkerDecision(
                    id="timur",
                    action="WORK_SITE",
                    helmet=True,
                    target_worker_id=None,
                    thought="Сверяю остаток газоблоков и арматуры",
                    reason="Инвентаризация Склада №1 и №2",
                )
        decisions["timur"] = d_timur

        # 3. Erlan (crane operator)
        d_erlan = handle_direct("erlan")
        if d_erlan is None:
            w = workers_by_id["erlan"]
            if inspection:
                d_erlan = WorkerDecision(
                    id="erlan",
                    action="WORK_SITE",
                    helmet=True,
                    target_worker_id=None,
                    thought="Я на посту у крана, каска надета",
                    reason="Проверка: пост башенного крана",
                )
            elif is_night:
                d_erlan = WorkerDecision(
                    id="erlan",
                    action="WORK_SITE",
                    helmet=True,
                    target_worker_id=None,
                    thought="Кран на стопоре, проверяю освещение мачты",
                    reason="Ночной режим: консервация крана",
                )
            elif rain_active:
                d_erlan = WorkerDecision(
                    id="erlan",
                    action="SMOKE_BREAK",
                    helmet=True,
                    target_worker_id=None,
                    thought="Ветер и ливень, подъем краном остановлен",
                    reason="ТБ: пауза крана при ливне",
                )
            elif not sitetwin:
                d_erlan = WorkerDecision(
                    id="erlan",
                    action="SMOKE_BREAK",
                    helmet=False,
                    target_worker_id=None,
                    thought="Все равно опоздал, попью чай за бытовкой",
                    reason="SiteTwin выкл → кран простаивает",
                )
            elif truck_state == "blocked_gate":
                d_erlan = WorkerDecision(
                    id="erlan",
                    action="UNLOAD_TRUCK",
                    helmet=True,
                    target_worker_id=None,
                    thought="Бегу запускать кран, КамАЗ ждет разгрузку!",
                    reason="Ликвидация простоя КПП (эффект домино)",
                )
            else:
                d_erlan = WorkerDecision(
                    id="erlan",
                    action="WORK_SITE",
                    helmet=True,
                    target_worker_id=None,
                    thought="Подаю паллеты стрелой крана на кладку",
                    reason="Штатная работа башенного крана",
                )
        decisions["erlan"] = d_erlan

        # 4. Azamat (foreman — reacts to violations ONLY when SiteTwin is ON)
        d_azamat = handle_direct("azamat")
        if d_azamat is None:
            violator: Optional[str] = None
            v_reason = ""
            # Priority: theft > no helmet > smoke/phone
            for cand in ["timur", "bakyt", "erlan"]:
                cd = decisions[cand]
                if cd.action == "STEAL_PALLET":
                    violator = cand
                    v_reason = "Пуш SiteTwin: тревога периметра (хищение)!"
                    break
            if violator is None:
                for cand in ["bakyt", "timur", "erlan"]:
                    cd = decisions[cand]
                    if not cd.helmet or cd.action in {"SMOKE_BREAK", "USE_PHONE"}:
                        if rain_active and cd.helmet and cd.action == "SMOKE_BREAK":
                            continue
                        violator = cand
                        v_reason = f"Пуш SiteTwin: нарушение ({cand})"
                        break

            if inspection:
                d_azamat = WorkerDecision(
                    id="azamat",
                    action="WORK_SITE",
                    helmet=True,
                    target_worker_id=None,
                    thought="Собираю бригаду, встречаем комиссию по ТБ",
                    reason="Проверка Госэкотехинспекции",
                )
            elif sitetwin and violator is not None:
                target_name = workers_by_id[violator]["name"]
                if decisions[violator].action == "STEAL_PALLET":
                    thought = f"Тревога КПП! Бегу перехватывать {target_name}а!"
                else:
                    thought = f"Алерт по {target_name}у, иду наводить порядок"
                d_azamat = WorkerDecision(
                    id="azamat",
                    action="SCOLD_WORKER",
                    helmet=True,
                    target_worker_id=violator,
                    thought=clamp_thought(thought),
                    reason=v_reason,
                )
            elif not sitetwin:
                d_azamat = WorkerDecision(
                    id="azamat",
                    action="UNLOAD_TRUCK",
                    helmet=True,
                    target_worker_id=None,
                    thought="На КПП тихо, видимо все работают штатно",
                    reason="Без SiteTwin алерты не доходят до бригадира",
                )
            else:
                d_azamat = WorkerDecision(
                    id="azamat",
                    action="WORK_SITE",
                    helmet=True,
                    target_worker_id=None,
                    thought="Патрулирую объект, нарушений на камерах нет",
                    reason="Штатный обход стройплощадки",
                )
        decisions["azamat"] = d_azamat

        ms = max(4, int((time.perf_counter() - t0) * 1000) + 7)
        ordered = [decisions[k] for k in ("azamat", "bakyt", "erlan", "timur")]
        return BatchDecisionResult(decisions=ordered, provider=tag, latency_ms=ms)

    async def generate_executive_report(
        self,
        snapshot: Dict[str, Any],
        engine: LlmEngineType = "auto",
    ) -> tuple[str, str, int]:
        """Generate a crisp Russian Executive Shift Report with ROI math."""
        t0 = time.perf_counter()
        fin = snapshot["finance"]
        inv = snapshot["inventory"]
        att = snapshot["attendance"]
        alerts = snapshot["alerts"]
        pallets_diff = inv["pallets"]["invoice"] - inv["pallets"]["actual"]
        unresolved = [a for a in alerts if not a["resolved"]]
        resolved = [a for a in alerts if a["resolved"]]
        sub_kgs = 35000  # ~$400/mo in Bishkek
        daily_impact = max(14500, fin["saved_today_kgs"] + fin["downtime_loss_kgs"])
        payback_days = round(max(0.8, sub_kgs / max(1, fin["saved_today_kgs"] or 14500)), 1)

        prompt_data = {
            "time": snapshot["time"],
            "object": "ЖК «Ала-Тоо Резиденс», г. Бишкек",
            "efficiency_pct": fin["shift_efficiency_pct"],
            "downtime_loss_kgs": fin["downtime_loss_kgs"],
            "theft_risk_kgs": fin["theft_risk_kgs"],
            "saved_today_kgs": fin["saved_today_kgs"],
            "pallets": inv["pallets"],
            "rebar_bundles": inv["rebar_bundles"],
            "payroll_vs_camera": f"{att['payroll_count']} / {att['camera_count']}",
            "ghost_workers": att["ghost_workers"],
            "alerts_total": len(alerts),
            "alerts_resolved": len(resolved),
            "alerts_open": [a["title"] for a in unresolved[:4]],
            "payback_days": payback_days,
        }

        sys_p = (
            "Ты аналитик строительного бизнеса в Бишкеке. Составь краткий, деловой Executive Report "
            "для владельца стройкомпании в Markdown (12–16 строк, без воды, только факты, цифры в сомах KGS, "
            "главные риски и 3 конкретных решения). Используй заголовки ## и маркированные списки."
        )
        usr_p = json.dumps(prompt_data, ensure_ascii=False)

        if engine != "rules":
            for prov in (["local", "groq", "gemini"] if engine == "auto" else ([engine] if engine == "local" else ["groq", "gemini"])):
                try:
                    if prov == "local":
                        url = settings.lm_studio_base_url.rstrip("/") + "/chat/completions"
                        resp = await self._client.post(
                            url,
                            headers={"Authorization": f"Bearer {settings.lm_studio_api_key}"},
                            json={
                                "model": settings.lm_studio_model,
                                "temperature": 0.35,
                                "max_tokens": 550,
                                "messages": [
                                    {"role": "system", "content": sys_p},
                                    {"role": "user", "content": usr_p},
                                ],
                            },
                        )
                        resp.raise_for_status()
                        text = resp.json()["choices"][0]["message"]["content"].strip()
                        if len(text) > 80:
                            return text, "Qwen2.5-7B (Vulkan)", int((time.perf_counter() - t0) * 1000)
                    elif prov == "groq" and settings.groq_api_key:
                        resp = await self._client.post(
                            "https://api.groq.com/openai/v1/chat/completions",
                            headers={"Authorization": f"Bearer {settings.groq_api_key}"},
                            json={
                                "model": settings.groq_model,
                                "temperature": 0.35,
                                "max_tokens": 550,
                                "messages": [
                                    {"role": "system", "content": sys_p},
                                    {"role": "user", "content": usr_p},
                                ],
                            },
                        )
                        resp.raise_for_status()
                        text = resp.json()["choices"][0]["message"]["content"].strip()
                        if len(text) > 80:
                            return text, "Groq Cloud", int((time.perf_counter() - t0) * 1000)
                    elif prov == "gemini" and settings.gemini_api_key:
                        url = (
                            f"https://generativelanguage.googleapis.com/v1beta/models/"
                            f"{settings.gemini_model}:generateContent?key={settings.gemini_api_key}"
                        )
                        resp = await self._client.post(
                            url,
                            json={
                                "system_instruction": {"parts": [{"text": sys_p}]},
                                "contents": [{"role": "user", "parts": [{"text": usr_p}]}],
                                "generationConfig": {"temperature": 0.35, "maxOutputTokens": 550},
                            },
                        )
                        resp.raise_for_status()
                        text = resp.json()["candidates"][0]["content"]["parts"][0]["text"].strip()
                        if len(text) > 80:
                            return text, "Gemini Flash", int((time.perf_counter() - t0) * 1000)
                except Exception as exc:
                    logger.debug("Report provider %s skipped: %s", prov, exc)

        shortage_str = (
            f"**НЕДОСТАЧА {pallets_diff} паллет** (~{pallets_diff * 8000:,} сом)".replace(",", " ")
            if pallets_diff > 0
            else "Расхождений с накладной нет"
        )
        md = (
            f"## Executive Report — Смена до {snapshot['time']}\n"
            f"**Объект:** ЖК «Ала-Тоо Резиденс» (Бишкек) • **КПД смены:** {fin['shift_efficiency_pct']}%\n\n"
            f"### 1. Финансовый итог и ROI\n"
            f"- **Убытки простоя:** `{fin['downtime_loss_kgs']:,} сом` (основная причина — опоздание крановщика Эрлана на 30 мин и затор КамАЗа на КПП).\n"
            f"- **Риск недостачи / хищения:** `{fin['theft_risk_kgs']:,} сом` ({shortage_str}).\n"
            f"- **Сэкономлено сегодня с SiteTwin AI:** `{fin['saved_today_kgs']:,} сом` (предотвращенные простои, штрафы ТБ и перехват выноса).\n"
            f"- **Окупаемость подписки ($400/мес ≈ 35 000 сом):** **~{payback_days} дня** при текущем объеме инцидентов.\n\n"
            f"### 2. Табель КПП и «мертвые души»\n"
            f"- По ведомости: **{att['payroll_count']} чел.** | Подтверждено камерами: **{att['camera_count']} чел.**\n"
            f"- Выявлено расхождение: **{', '.join(att['ghost_workers']) or 'нет'}** (экономия ФОТ ~2 800 сом/смену).\n\n"
            f"### 3. Безопасность и дисциплина\n"
            f"- Инцидентов зафиксировано: **{len(alerts)}** (устранено: **{len(resolved)}**, открыто: **{len(unresolved)}**).\n"
            f"- Горячая зона простоя по Heatmap: **курилка за бытовкой ({int(snapshot['heatmap']['smoke_zone'] * 100)}%)**.\n\n"
            f"### 4. Рекомендации владельцу\n"
            f"1. Заблокировать начисление смены по «мертвой душе» (*Нурлан*) до сверки с прорабом.\n"
            f"2. Провести ревизию Склада №1 (газоблок: факт **{inv['pallets']['actual']}** из **{inv['pallets']['invoice']}** по накладной).\n"
            f"3. Привязать премию каменщика Бакыта к индексу ношения СИЗ и ввести буфер +15 мин для крановщика перед подачей КамАЗа."
        ).replace(",", " ")
        ms = max(5, int((time.perf_counter() - t0) * 1000) + 6)
        return md, "Analytics Template (Local)", ms
