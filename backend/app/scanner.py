from __future__ import annotations

import base64
import json
import logging
import re
import time
import uuid
from pathlib import Path
from typing import Any, Dict, List, Literal, Optional

import httpx
from pydantic import BaseModel, Field

from .config import DEMO_DATA_DIR, settings

logger = logging.getLogger("sitetwin.scanner")

ROOM_CONFIG_PATH = DEMO_DATA_DIR / "room_scene.json"

RoleType = Literal[
    "pallet",       # Паллета газоблока (Склад №1)
    "rebar",        # Связка арматуры (Склад №2)
    "tools",        # Инструмент / оборудование
    "worker",       # Рабочий / СИЗ
    "warehouse",    # Зона склада (ROI)
    "work_zone",    # Зона работ (ROI)
    "kpp_door",     # Дверь / линия КПП
    "danger_zone",  # Опасная зона / запрет
    "ignore",       # Игнорировать
]

COCO_ROLE_MAP: Dict[str, tuple[str, RoleType, int]] = {
    "book": ("Паллета газоблока", "pallet", 8000),
    "suitcase": ("Паллета материалов", "pallet", 8000),
    "bottle": ("Связка арматуры", "rebar", 4500),
    "cup": ("Банка краски / мастики", "tools", 1500),
    "backpack": ("Ящик инструментов", "tools", 12000),
    "handbag": ("Сумка инструментов", "tools", 9000),
    "laptop": ("Пост контроля / ПК", "tools", 35000),
    "cell phone": ("Смартфон (контроль простоя)", "ignore", 0),
    "chair": ("Зона отдыха / пост", "work_zone", 0),
    "dining table": ("Рабочий стол / зона кладки", "work_zone", 0),
    "person": ("Рабочий (контроль СИЗ)", "worker", 0),
    "tv": ("Монитор охраны", "tools", 25000),
}

DEFAULT_ROLE_PRICE: Dict[str, int] = {
    "pallet": 8000,
    "rebar": 4500,
    "tools": 10000,
    "worker": 0,
    "warehouse": 0,
    "work_zone": 0,
    "kpp_door": 0,
    "danger_zone": 0,
    "ignore": 0,
}


class ScannedObject(BaseModel):
    id: str = Field(default_factory=lambda: f"OBJ-{uuid.uuid4().hex[:5].upper()}")
    detected_class: str = "object"
    ai_guess: str = "Предмет"
    label: str = "Паллета газоблока"
    role: RoleType = "pallet"
    confidence: float = 0.85
    # Normalized bounding box [x, y, w, h] in 0..1
    box: List[float] = Field(min_length=4, max_length=4)
    unit_price_kgs: int = 8000
    track_theft: bool = True
    # Optional custom 3D placement calculated from box center
    world_x: float = 0.0
    world_z: float = 0.0
    user_edited: bool = False


class RoomSceneConfig(BaseModel):
    room_name: str = "Мой макет / комната"
    source: str = "webcam"
    updated_at: str = ""
    objects: List[ScannedObject] = Field(default_factory=list)
    snapshot_preview: Optional[str] = None


class ScanAnalyzeRequest(BaseModel):
    image_base64: str
    provider: Literal["auto", "gemini", "yolo", "demo"] = "auto"
    room_name: str = "Мой макет / комната"


class ScanAnalyzeResponse(BaseModel):
    provider: str
    latency_ms: int
    note: str
    objects: List[ScannedObject]


def box_to_world(box: List[float]) -> tuple[float, float]:
    """Map normalized 2D image box center (0..1) into the 3D Warehouse/Site coordinates."""
    cx = max(0.0, min(1.0, box[0] + box[2] * 0.5))
    cy = max(0.0, min(1.0, box[1] + box[3] * 0.5))
    wx = round(-14.5 + cx * 27.0, 2)
    wz = round(-9.5 + cy * 19.0, 2)
    return wx, wz


def _strip_data_url(b64: str) -> tuple[bytes, str]:
    mime = "image/jpeg"
    if "," in b64 and b64.startswith("data:"):
        header, payload = b64.split(",", 1)
        m = re.search(r"data:([^;]+);", header)
        if m:
            mime = m.group(1)
        return base64.b64decode(payload), mime
    return base64.b64decode(b64), mime


def _try_local_yolo(raw_bytes: bytes) -> Optional[List[ScannedObject]]:
    try:
        import cv2
        import numpy as np
        from ultralytics import YOLO
    except Exception:
        return None

    arr = np.frombuffer(raw_bytes, dtype=np.uint8)
    frame = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if frame is None:
        return None
    h, w = frame.shape[:2]
    # Prefer yolo11m if already cached, else fast yolo11n
    weights = "yolo11m.pt" if Path("yolo11m.pt").exists() else "yolo11n.pt"
    model = YOLO(weights)
    res = model.predict(frame, conf=0.25, verbose=False)[0]
    names = res.names or {}

    objs: List[ScannedObject] = []
    if res.boxes is not None:
        for idx, b in enumerate(res.boxes):
            cls_id = int(b.cls[0])
            cls_name = str(names.get(cls_id, f"class_{cls_id}"))
            conf = round(float(b.conf[0]), 2)
            x1, y1, x2, y2 = b.xyxy[0].tolist()
            box = [
                round(max(0.0, x1 / w), 4),
                round(max(0.0, y1 / h), 4),
                round(max(0.02, (x2 - x1) / w), 4),
                round(max(0.02, (y2 - y1) / h), 4),
            ]
            label, role, price = COCO_ROLE_MAP.get(
                cls_name, (f"Объект ({cls_name})", "tools", 5000)
            )
            wx, wz = box_to_world(box)
            objs.append(
                ScannedObject(
                    id=f"OBJ-{idx + 1:02d}",
                    detected_class=cls_name,
                    ai_guess=f"{cls_name} → {label}",
                    label=label,
                    role=role,
                    confidence=conf,
                    box=box,
                    unit_price_kgs=price,
                    track_theft=role in {"pallet", "rebar", "tools"},
                    world_x=wx,
                    world_z=wz,
                )
            )
    return objs


async def _try_gemini_vision(raw_bytes: bytes, mime: str) -> Optional[List[ScannedObject]]:
    if not settings.gemini_api_key.strip():
        return None

    b64_img = base64.b64encode(raw_bytes).decode("ascii")
    prompt = (
        "Проанализируй это фото комнаты/стола/склада для создания цифрового 3D-двойника стройки (SiteTwin AI). "
        "Найди ВСЕ заметные предметы и ключевые зоны (книги, коробки, бутылки, рюкзаки, инструменты, ноутбук, "
        "стул, стол, дверь/проход, кепку/каску, человека, пустую зону на полу/столе). Максимум 14 объектов.\n"
        "Для каждого объекта верни:\n"
        "- detected_class: что это в реальности по-русски (1–3 слова, например 'Книга (красная)', 'Бутылка воды', 'Дверь')\n"
        "- label: предложенное название на стройке (например 'Паллета газоблока', 'Связка арматуры', 'Ящик инструментов', 'Линия КПП')\n"
        "- role: строго одно из: pallet, rebar, tools, worker, warehouse, work_zone, kpp_door, danger_zone, ignore\n"
        "- confidence: число 0.5..0.99\n"
        "- box_2d: [ymin, xmin, ymax, xmax] в масштабе 0..1000 (стандарт Gemini bounding boxes!)\n"
        "Верни СТРОГО JSON-объект вида {\"objects\": [...]} без лишнего текста."
    )

    url = (
        f"https://generativelanguage.googleapis.com/v1beta/models/"
        f"{settings.gemini_model}:generateContent?key={settings.gemini_api_key}"
    )
    body = {
        "contents": [
            {
                "role": "user",
                "parts": [
                    {"text": prompt},
                    {"inline_data": {"mime_type": mime, "data": b64_img}},
                ],
            }
        ],
        "generationConfig": {
            "temperature": 0.2,
            "maxOutputTokens": 1200,
            "responseMimeType": "application/json",
        },
    }

    async with httpx.AsyncClient(timeout=httpx.Timeout(18.0, connect=4.0)) as client:
        resp = await client.post(url, json=body)
        resp.raise_for_status()
        data = resp.json()
        text = data["candidates"][0]["content"]["parts"][0]["text"].strip()
        if text.startswith("```"):
            text = re.sub(r"^```(?:json)?\s*", "", text)
            text = re.sub(r"\s*```$", "", text)
        parsed = json.loads(text)

    raw_items = parsed.get("objects", parsed if isinstance(parsed, list) else [])
    valid_roles = set(DEFAULT_ROLE_PRICE.keys())
    out: List[ScannedObject] = []
    for idx, it in enumerate(raw_items[:16]):
        if not isinstance(it, dict):
            continue
        b2d = it.get("box_2d")
        if isinstance(b2d, list) and len(b2d) == 4:
            ymin, xmin, ymax, xmax = [float(v) / 1000.0 for v in b2d]
            x = max(0.0, min(0.96, xmin))
            y = max(0.0, min(0.96, ymin))
            w = max(0.03, min(1.0 - x, xmax - xmin))
            h = max(0.03, min(1.0 - y, ymax - ymin))
            box = [round(x, 4), round(y, 4), round(w, 4), round(h, 4)]
        else:
            nb = it.get("box")
            if not (isinstance(nb, list) and len(nb) == 4):
                continue
            box = [round(max(0.0, min(1.0, float(v))), 4) for v in nb]

        role_raw = str(it.get("role", "tools")).strip().lower()
        role: RoleType = role_raw if role_raw in valid_roles else "tools"  # type: ignore[assignment]
        det = str(it.get("detected_class", "Предмет"))[:40]
        lbl = str(it.get("label", det))[:44]
        conf = round(max(0.4, min(0.99, float(it.get("confidence", 0.86)))), 2)
        price = DEFAULT_ROLE_PRICE.get(role, 0)
        wx, wz = box_to_world(box)
        out.append(
            ScannedObject(
                id=f"OBJ-{idx + 1:02d}",
                detected_class=det,
                ai_guess=f"{det} → {lbl}",
                label=lbl,
                role=role,
                confidence=conf,
                box=box,
                unit_price_kgs=price,
                track_theft=role in {"pallet", "rebar", "tools"},
                world_x=wx,
                world_z=wz,
            )
        )
    return out


def _demo_suggestions() -> List[ScannedObject]:
    """Smart starter suggestions when offline (no Gemini key / no local YOLO installed yet)."""
    seeds: List[tuple[str, str, RoleType, float, List[float], int]] = [
        ("Книга #1", "Паллета газоблока #1", "pallet", 0.91, [0.10, 0.24, 0.14, 0.13], 8000),
        ("Книга #2", "Паллета газоблока #2", "pallet", 0.89, [0.26, 0.25, 0.14, 0.13], 8000),
        ("Книга #3", "Паллета газоблока #3", "pallet", 0.87, [0.16, 0.43, 0.14, 0.13], 8000),
        ("Бутылка #1", "Связка арматуры #1", "rebar", 0.86, [0.46, 0.17, 0.08, 0.16], 4500),
        ("Бутылка #2", "Связка арматуры #2", "rebar", 0.84, [0.56, 0.18, 0.08, 0.16], 4500),
        ("Рюкзак / коробка", "Ящик инструментов", "tools", 0.78, [0.43, 0.60, 0.18, 0.18], 12000),
        ("Дверной проем", "Линия КПП (выход)", "kpp_door", 0.82, [0.78, 0.14, 0.16, 0.72], 0),
    ]
    out: List[ScannedObject] = []
    for idx, (det, lbl, role, conf, box, price) in enumerate(seeds):
        wx, wz = box_to_world(box)
        out.append(
            ScannedObject(
                id=f"OBJ-{idx + 1:02d}",
                detected_class=det,
                ai_guess=f"{det} → {lbl}",
                label=lbl,
                role=role,
                confidence=conf,
                box=box,
                unit_price_kgs=price,
                track_theft=role in {"pallet", "rebar", "tools"},
                world_x=wx,
                world_z=wz,
            )
        )
    return out


async def analyze_room_image(req: ScanAnalyzeRequest) -> ScanAnalyzeResponse:
    t0 = time.perf_counter()
    raw_bytes, mime = _strip_data_url(req.image_base64)

    if req.provider in {"auto", "gemini"}:
        try:
            res = await _try_gemini_vision(raw_bytes, mime)
            if res is not None and len(res) > 0:
                ms = int((time.perf_counter() - t0) * 1000)
                return ScanAnalyzeResponse(
                    provider=f"Gemini Vision ({settings.gemini_model})",
                    latency_ms=ms,
                    note="ИИ распознал реальные предметы на кадре. Отредактируйте, удалите лишнее или добавьте свои рамки.",
                    objects=res,
                )
        except Exception as exc:
            logger.warning("Gemini Vision scan skipped: %s", exc)
            if req.provider == "gemini":
                ms = int((time.perf_counter() - t0) * 1000)
                return ScanAnalyzeResponse(
                    provider="Шаблон (нет GEMINI_API_KEY / сети)",
                    latency_ms=ms,
                    note="Добавьте GEMINI_API_KEY в .env для реального Vision-сканирования любых предметов. Сейчас показаны стартовые рамки — их можно двигать и менять.",
                    objects=_demo_suggestions(),
                )

    if req.provider in {"auto", "yolo"}:
        try:
            res = _try_local_yolo(raw_bytes)
            if res is not None:
                ms = int((time.perf_counter() - t0) * 1000)
                note = (
                    f"Локальный YOLO нашел {len(res)} объект(ов). Проверьте роли и при необходимости дорисуйте зоны."
                    if res
                    else "YOLO не нашел COCO-предметы на кадре — добавьте рамки вручную кнопкой «+ Нарисовать рамку»."
                )
                return ScanAnalyzeResponse(
                    provider="Local YOLO11 (ultralytics)",
                    latency_ms=ms,
                    note=note,
                    objects=res,
                )
        except Exception as exc:
            logger.warning("Local YOLO scan skipped: %s", exc)

    ms = max(12, int((time.perf_counter() - t0) * 1000) + 18)
    return ScanAnalyzeResponse(
        provider="Демо-разметка (офлайн)",
        latency_ms=ms,
        note="Для авто-поиска реальных предметов добавьте GEMINI_API_KEY в .env или установите `pip install -r cv/requirements-cv.txt`. Все рамки можно менять, удалять и рисовать вручную!",
        objects=_demo_suggestions(),
    )


async def fetch_ipcam_jpeg(raw_url: str) -> bytes:
    """
    Fetch a single JPEG frame from Xiaomi IP Webcam without browser CORS errors.
    Supports both `/shot.jpg` and `/video` MJPEG URLs automatically.
    """
    url = raw_url.strip()
    if not (url.startswith("http://") or url.startswith("https://")):
        raise ValueError("URL должен начинаться с http:// или https://")

    candidates = [url]
    if url.rstrip("/").endswith("/video"):
        candidates.insert(0, url.rstrip("/")[:-6] + "/shot.jpg")

    async with httpx.AsyncClient(timeout=httpx.Timeout(4.5, connect=2.5)) as client:
        last_err: Exception | None = None
        for target in candidates:
            try:
                if target.endswith(".jpg") or "shot" in target:
                    r = await client.get(target)
                    r.raise_for_status()
                    if r.content[:2] == b"\xff\xd8":
                        return r.content
                else:
                    # Stream MJPEG and extract first complete JPEG frame
                    buf = bytearray()
                    async with client.stream("GET", target) as r:
                        r.raise_for_status()
                        async for chunk in r.aiter_bytes(8192):
                            buf.extend(chunk)
                            start = buf.find(b"\xff\xd8")
                            if start != -1:
                                end = buf.find(b"\xff\xd9", start + 2)
                                if end != -1:
                                    return bytes(buf[start : end + 2])
                            if len(buf) > 2_500_000:
                                break
            except Exception as exc:
                last_err = exc
                continue
        raise RuntimeError(f"Не удалось получить кадр с камеры: {last_err}")


def load_room_config() -> Optional[RoomSceneConfig]:
    if not ROOM_CONFIG_PATH.exists():
        return None
    try:
        data = json.loads(ROOM_CONFIG_PATH.read_text(encoding="utf-8"))
        return RoomSceneConfig.model_validate(data)
    except Exception:
        return None


def save_room_config(cfg: RoomSceneConfig) -> RoomSceneConfig:
    from datetime import datetime

    cfg.updated_at = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    for obj in cfg.objects:
        wx, wz = box_to_world(obj.box)
        obj.world_x = wx
        obj.world_z = wz
    ROOM_CONFIG_PATH.write_text(cfg.model_dump_json(indent=2), encoding="utf-8")
    return cfg
