from __future__ import annotations

import asyncio
import base64
import html
import logging
import re
import time
from typing import Awaitable, Callable, Dict, Optional

from .config import settings
from .models import AlertItem

logger = logging.getLogger("sitetwin.telegram")

try:
    from aiogram import Bot, Dispatcher, F
    from aiogram.filters import Command
    from aiogram.types import (
        BufferedInputFile,
        CallbackQuery,
        InlineKeyboardButton,
        InlineKeyboardMarkup,
        Message,
    )

    AIOGRAM_AVAILABLE = True
except Exception:
    AIOGRAM_AVAILABLE = False

CAM_LABELS = {
    "cam1": "CAM-01 (КПП / Въезд)",
    "cam2": "CAM-02 (Внутри склада №1)",
    "cam3": "CAM-03 (Кран / Кладка)",
    "cam4": "CAM-04 (Бытовка / Курилка)",
}


class TelegramForemanBot:
    """
    Two-way aiogram 3 long-polling bot (no public HTTPS webhook required).
    Smart boss buttons on every alert:
      - ✅ Нарушение устранено
      - 📢 Выслать Азамата
      - 🔒 Заблокировать КПП и склад
    Plus free-form text commands sent straight to a worker or the whole brigade!
    """

    def __init__(
        self,
        on_resolve: Callable[[str, str], Awaitable[bool]],
        on_dispatch_foreman: Callable[[str, str], Awaitable[str]],
        on_lockdown: Callable[[str, str], Awaitable[str]],
        on_text_command: Callable[[str, str], Awaitable[str]],
        on_status_request: Callable[[], str],
    ) -> None:
        self._on_resolve = on_resolve
        self._on_dispatch_foreman = on_dispatch_foreman
        self._on_lockdown = on_lockdown
        self._on_text_command = on_text_command
        self._on_status_request = on_status_request
        self._bot: Optional["Bot"] = None
        self._dp: Optional["Dispatcher"] = None
        self._poll_task: Optional[asyncio.Task] = None
        self._chat_id: Optional[str] = settings.telegram_chat_id.strip() or None
        self._cooldowns: Dict[str, float] = {}
        self.connected: bool = False

    async def start(self) -> None:
        token = settings.telegram_bot_token.strip()
        if not token:
            logger.info("Telegram bot token not set — running without Telegram.")
            return
        if not AIOGRAM_AVAILABLE:
            logger.warning("aiogram not installed — Telegram integration disabled.")
            return

        try:
            self._bot = Bot(token=token)
            self._dp = Dispatcher()

            @self._dp.message(Command("start"))
            async def cmd_start(msg: Message) -> None:
                self._chat_id = str(msg.chat.id)
                logger.info("Captured boss Telegram chat_id=%s", self._chat_id)
                await msg.answer(
                    "🏗 <b>SiteTwin AI — Пульт Босса подключен!</b>\n"
                    f"Ваш <code>chat_id</code>: <code>{self._chat_id}</code>\n\n"
                    "• Сюда прилетают фото с камер <code>CAM-01..04</code> и CV-видео.\n"
                    "• Под каждым алертом: <b>✅ Устранено</b>, <b>📢 Выслать Азамата</b> и <b>🔒 Закрыть КПП</b>.\n"
                    "• <b>Напишите любое сообщение</b> (например: <i>«Бакыт, надень каску!»</i> или <i>«Всем собраться у склада»</i>) — оно мгновенно выполнится в 3D!\n"
                    "• Команда /status — сводка смены.",
                    parse_mode="HTML",
                )

            @self._dp.message(Command("status"))
            async def cmd_status(msg: Message) -> None:
                self._chat_id = str(msg.chat.id)
                text = self._on_status_request()
                await msg.answer(text, parse_mode="HTML")

            @self._dp.callback_query(F.data.startswith("resolve:"))
            async def cb_resolve(query: CallbackQuery) -> None:
                alert_id = (query.data or "").split(":", 1)[1]
                actor = query.from_user.first_name or "Босс"
                ok = await self._on_resolve(alert_id, f"Telegram ({actor})")
                await query.answer(
                    "✅ Маяк в 3D-двойнике стал зеленым!" if ok else "Инцидент уже закрыт.",
                    show_alert=False,
                )
                await self._append_msg_status(query, f"✅ <b>УСТРАНЕНО</b> ({actor})", clear_kb=True)

            @self._dp.callback_query(F.data.startswith("dispatch:"))
            async def cb_dispatch(query: CallbackQuery) -> None:
                alert_id = (query.data or "").split(":", 1)[1]
                actor = query.from_user.first_name or "Босс"
                reply = await self._on_dispatch_foreman(alert_id, f"Telegram ({actor})")
                await query.answer(reply[:180], show_alert=False)
                await self._append_msg_status(query, f"📢 <i>{html.escape(reply)}</i>", clear_kb=False)

            @self._dp.callback_query(F.data.startswith("lockdown:"))
            async def cb_lockdown(query: CallbackQuery) -> None:
                alert_id = (query.data or "").split(":", 1)[1]
                actor = query.from_user.first_name or "Босс"
                reply = await self._on_lockdown(alert_id, f"Telegram ({actor})")
                await query.answer(reply[:180], show_alert=False)
                await self._append_msg_status(query, f"🔒 <i>{html.escape(reply)}</i>", clear_kb=False)

            @self._dp.message(F.text & ~F.text.startswith("/"))
            async def handle_boss_text(msg: Message) -> None:
                self._chat_id = str(msg.chat.id)
                actor = (msg.from_user.first_name if msg.from_user else None) or "Босс"
                txt = (msg.text or "").strip()
                if not txt:
                    return
                res = await self._on_text_command(txt, f"Telegram ({actor})")
                await msg.answer(f"📡 <b>Передано на объект:</b>\n{html.escape(res)}", parse_mode="HTML")

            me = await self._bot.get_me()
            self.connected = True
            logger.info("Telegram bot @%s connected (long polling).", me.username)
            self._poll_task = asyncio.create_task(self._run_polling())
        except Exception as exc:
            self.connected = False
            logger.warning("Telegram bot failed to start (offline/bad token): %s", exc)
            if self._bot is not None:
                try:
                    await self._bot.session.close()
                except Exception:
                    pass
                self._bot = None

    async def _append_msg_status(self, query: "CallbackQuery", line_html: str, clear_kb: bool) -> None:
        try:
            msg = query.message
            if msg is None:
                return
            markup = None if clear_kb else getattr(msg, "reply_markup", None)
            if hasattr(msg, "edit_caption") and getattr(msg, "caption", None):
                new_cap = f"{msg.caption}\n{line_html}"
                await msg.edit_caption(caption=new_cap, parse_mode="HTML", reply_markup=markup)
            elif hasattr(msg, "edit_text") and getattr(msg, "text", None):
                new_txt = f"{msg.text}\n{line_html}"
                await msg.edit_text(text=new_txt, parse_mode="HTML", reply_markup=markup)
        except Exception as exc:
            logger.debug("Could not edit Telegram message: %s", exc)

    async def _run_polling(self) -> None:
        if self._dp is None or self._bot is None:
            return
        try:
            await self._dp.start_polling(self._bot, handle_signals=False)
        except asyncio.CancelledError:
            pass
        except Exception as exc:
            logger.warning("Telegram polling stopped: %s", exc)
            self.connected = False

    async def stop(self) -> None:
        if self._poll_task is not None:
            self._poll_task.cancel()
            try:
                await self._poll_task
            except asyncio.CancelledError:
                pass
            self._poll_task = None
        if self._bot is not None:
            try:
                await self._bot.session.close()
            except Exception:
                pass
            self._bot = None
        self.connected = False

    def _cooldown_ok(self, key: str, force: bool = False) -> bool:
        if force:
            self._cooldowns[key] = time.monotonic()
            return True
        now = time.monotonic()
        last = self._cooldowns.get(key, 0.0)
        if now - last < settings.telegram_alert_cooldown_sec:
            return False
        self._cooldowns[key] = now
        return True

    async def send_alert(
        self,
        alert: AlertItem,
        image_base64: Optional[str] = None,
        force: bool = False,
        source_label: Optional[str] = None,
    ) -> bool:
        if not self.connected or self._bot is None or not self._chat_id:
            return False

        dedup_key = f"{alert.worker_id or 'site'}:{alert.zone}:{alert.title}"
        if not self._cooldown_ok(dedup_key, force=force):
            logger.debug("Skipping Telegram alert (cooldown): %s", dedup_key)
            return False

        sev_icon = {
            "critical": "🚨",
            "high": "🔴",
            "medium": "🟡",
            "low": "🔵",
        }.get(alert.severity, "⚠️")

        cam_text = source_label or CAM_LABELS.get(alert.camera_id, alert.camera_id.upper())
        caption = (
            f"{sev_icon} <b>SiteTwin AI — {html.escape(alert.title)}</b>\n"
            f"🆔 <code>{alert.id}</code> • 🕒 {alert.time}\n"
            f"📹 Камера: <b>{html.escape(cam_text)}</b>\n\n"
            f"🤖 <i>ИИ-акт:</i> {html.escape(alert.ai_summary)}"
        )

        # Smart action buttons for the boss!
        rows = [
            [
                InlineKeyboardButton(
                    text="✅ Устранено",
                    callback_data=f"resolve:{alert.id}",
                ),
                InlineKeyboardButton(
                    text="📢 Выслать Азамата",
                    callback_data=f"dispatch:{alert.id}",
                ),
            ],
            [
                InlineKeyboardButton(
                    text="🔒 Закрыть КПП и склад",
                    callback_data=f"lockdown:{alert.id}",
                ),
            ],
        ]
        keyboard = InlineKeyboardMarkup(inline_keyboard=rows)

        try:
            if image_base64:
                b64 = image_base64.split(",", 1)[1] if "," in image_base64 else image_base64
                raw = base64.b64decode(b64)
                photo = BufferedInputFile(raw, filename=f"{alert.id}.jpg")
                await self._bot.send_photo(
                    chat_id=self._chat_id,
                    photo=photo,
                    caption=caption,
                    parse_mode="HTML",
                    reply_markup=keyboard,
                )
            else:
                await self._bot.send_message(
                    chat_id=self._chat_id,
                    text=caption,
                    parse_mode="HTML",
                    reply_markup=keyboard,
                )
            return True
        except Exception as exc:
            logger.warning("Failed to send Telegram alert %s: %s", alert.id, exc)
            return False

    async def send_report(self, markdown_text: str) -> bool:
        if not self.connected or self._bot is None or not self._chat_id:
            return False
        safe = html.escape(markdown_text)
        safe = re.sub(r"^### (.+)$", r"\n<b>\1</b>", safe, flags=re.MULTILINE)
        safe = re.sub(r"^## (.+)$", r"📊 <b>\1</b>", safe, flags=re.MULTILINE)
        safe = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", safe)
        safe = re.sub(r"`(.+?)`", r"<code>\1</code>", safe)
        if len(safe) > 4000:
            safe = safe[:3990] + "\n…"
        try:
            await self._bot.send_message(
                chat_id=self._chat_id,
                text=safe,
                parse_mode="HTML",
            )
            return True
        except Exception as exc:
            logger.warning("Failed to send Telegram shift report: %s", exc)
            return False
