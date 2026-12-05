from __future__ import annotations

import json
from pathlib import Path
from typing import Any, Optional
import aiosqlite

from .config import settings
from .models import AlertItem


class Database:
    """Lightweight async SQLite storage strictly for persistent incidents & shift reports."""

    def __init__(self, db_path: str | None = None) -> None:
        self.db_path = Path(db_path or settings.sqlite_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._conn: Optional[aiosqlite.Connection] = None

    async def connect(self) -> None:
        self._conn = await aiosqlite.connect(str(self.db_path))
        self._conn.row_factory = aiosqlite.Row
        await self._conn.execute("PRAGMA journal_mode=WAL;")
        await self._conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS alerts (
                id TEXT PRIMARY KEY,
                time TEXT NOT NULL,
                severity TEXT NOT NULL,
                zone TEXT NOT NULL,
                x REAL NOT NULL,
                z REAL NOT NULL,
                title TEXT NOT NULL,
                ai_summary TEXT NOT NULL,
                worker_id TEXT,
                resolved INTEGER NOT NULL DEFAULT 0,
                resolved_by TEXT,
                telegram_sent INTEGER NOT NULL DEFAULT 0,
                created_at TEXT DEFAULT (datetime('now'))
            );

            CREATE TABLE IF NOT EXISTS shift_reports (
                id TEXT PRIMARY KEY,
                generated_at TEXT NOT NULL,
                provider TEXT NOT NULL,
                latency_ms INTEGER NOT NULL,
                summary_markdown TEXT NOT NULL,
                kpi_json TEXT NOT NULL,
                telegram_sent INTEGER NOT NULL DEFAULT 0
            );
            """
        )
        await self._conn.commit()

    async def close(self) -> None:
        if self._conn is not None:
            await self._conn.close()
            self._conn = None

    async def upsert_alert(self, alert: AlertItem) -> None:
        if self._conn is None:
            return
        await self._conn.execute(
            """
            INSERT INTO alerts (
                id, time, severity, zone, x, z, title, ai_summary,
                worker_id, resolved, resolved_by, telegram_sent
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                resolved = excluded.resolved,
                resolved_by = excluded.resolved_by,
                telegram_sent = excluded.telegram_sent,
                ai_summary = excluded.ai_summary
            """,
            (
                alert.id,
                alert.time,
                alert.severity,
                alert.zone,
                alert.x,
                alert.z,
                alert.title,
                alert.ai_summary,
                alert.worker_id,
                1 if alert.resolved else 0,
                alert.resolved_by,
                1 if alert.telegram_sent else 0,
            ),
        )
        await self._conn.commit()

    async def mark_alert_resolved(self, alert_id: str, resolved_by: str) -> None:
        if self._conn is None:
            return
        await self._conn.execute(
            "UPDATE alerts SET resolved = 1, resolved_by = ? WHERE id = ?",
            (resolved_by, alert_id),
        )
        await self._conn.commit()

    async def mark_alert_telegram_sent(self, alert_id: str) -> None:
        if self._conn is None:
            return
        await self._conn.execute(
            "UPDATE alerts SET telegram_sent = 1 WHERE id = ?",
            (alert_id,),
        )
        await self._conn.commit()

    async def save_report(
        self,
        report_id: str,
        generated_at: str,
        provider: str,
        latency_ms: int,
        summary_markdown: str,
        kpi: dict[str, Any],
        telegram_sent: bool,
    ) -> None:
        if self._conn is None:
            return
        await self._conn.execute(
            """
            INSERT OR REPLACE INTO shift_reports (
                id, generated_at, provider, latency_ms, summary_markdown, kpi_json, telegram_sent
            ) VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                report_id,
                generated_at,
                provider,
                latency_ms,
                summary_markdown,
                json.dumps(kpi, ensure_ascii=False),
                1 if telegram_sent else 0,
            ),
        )
        await self._conn.commit()

    async def list_reports(self, limit: int = 10) -> list[dict[str, Any]]:
        if self._conn is None:
            return []
        async with self._conn.execute(
            "SELECT * FROM shift_reports ORDER BY generated_at DESC LIMIT ?",
            (limit,),
        ) as cur:
            rows = await cur.fetchall()
            return [
                {
                    "id": r["id"],
                    "generated_at": r["generated_at"],
                    "provider": r["provider"],
                    "latency_ms": r["latency_ms"],
                    "summary_markdown": r["summary_markdown"],
                    "kpi": json.loads(r["kpi_json"]),
                    "telegram_sent": bool(r["telegram_sent"]),
                }
                for r in rows
            ]
