from __future__ import annotations

from pathlib import Path
from pydantic_settings import BaseSettings, SettingsConfigDict


ROOT_DIR = Path(__file__).resolve().parents[2]
BACKEND_DIR = ROOT_DIR / "backend"
FRONTEND_DIST_DIR = ROOT_DIR / "frontend" / "dist"
DEMO_DATA_DIR = BACKEND_DIR / "data"
DEMO_MEDIA_DIR = DEMO_DATA_DIR / "demo"


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=str(ROOT_DIR / ".env"),
        env_file_encoding="utf-8",
        extra="ignore",
    )

    host: str = "0.0.0.0"
    port: int = 8000

    # Local LM Studio (RX 9060 XT, Vulkan)
    lm_studio_base_url: str = "http://127.0.0.1:1234/v1"
    lm_studio_model: str = "qwen2.5-7b-instruct"
    lm_studio_api_key: str = "lm-studio"

    # Cloud fallbacks
    groq_api_key: str = ""
    groq_model: str = "llama-3.3-70b-versatile"

    gemini_api_key: str = ""
    gemini_model: str = "gemini-2.0-flash"

    llm_timeout_sec: float = 7.0
    llm_tick_interval_sec: float = 13.0

    # Telegram bot (aiogram long polling)
    telegram_bot_token: str = ""
    telegram_chat_id: str = ""
    telegram_alert_cooldown_sec: int = 25

    sqlite_path: str = str(DEMO_DATA_DIR / "sitetwin.db")


settings = Settings()

DEMO_DATA_DIR.mkdir(parents=True, exist_ok=True)
DEMO_MEDIA_DIR.mkdir(parents=True, exist_ok=True)
