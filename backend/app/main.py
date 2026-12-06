from __future__ import annotations

import asyncio
import base64
import json
import logging
import re
import uuid
from contextlib import asynccontextmanager
from datetime import datetime
from typing import Any, Dict, Set

from fastapi import FastAPI, File, HTTPException, UploadFile, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response
from fastapi.staticfiles import StaticFiles

from .config import DEMO_DATA_DIR, DEMO_MEDIA_DIR, FRONTEND_DIST_DIR, ROOT_DIR, settings
from .database import Database
from .llm_brain import LlmBrain
from .scanner import (
    ROOM_CONFIG_PATH,
    RoomSceneConfig,
    ScanAnalyzeRequest,
    ScanAnalyzeResponse,
    analyze_room_image,
    fetch_ipcam_jpeg,
    load_room_config,
    save_room_config,
)
from .models import (
    AlertItem,
    AlertScreenshotRequest,
    BossOrderRequest,
    CvTriggerAlertRequest,
    DoorsUpdateRequest,
    GodEventRequest,
    ReportRequest,
    ResolveAlertRequest,
    SetLlmEngineRequest,
    SetModeRequest,
    SetNightRequest,
    SetWeatherRequest,
    ShiftReportResponse,
    TelegramRules,
    ToggleSiteTwinRequest,
    WorkerCommandRequest,
    WorkerManualActionRequest,
    WorkerManualToggleRequest,
    WorkerMoveRequest,
)
from .simulation import SiteSimulation
from .telegram_bot import TelegramForemanBot
from .waypoints import camera_for_zone

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
logger = logging.getLogger("sitetwin.api")

db = Database()
brain = LlmBrain()
sim = SiteSimulation()
ws_clients: Set[WebSocket] = set()

llm_wake_event = asyncio.Event()
llm_generation: int = 0
llm_inflight_task: asyncio.Task | None = None
bg_tasks: list[asyncio.Task] = []

EVIDENCE_DIR = DEMO_DATA_DIR / "evidence"
EVIDENCE_DIR.mkdir(parents=True, exist_ok=True)


def _save_evidence_jpeg(alert_id: str, image_base64: str | None) -> str | None:
    """Persist alert snapshot JPEG to backend/data/evidence/ and return its URL."""
    if not image_base64:
        return None
    try:
        payload = image_base64.split(",", 1)[1] if "," in image_base64 else image_base64
        raw = base64.b64decode(payload, validate=False)
        if not raw or len(raw) > 5 * 1024 * 1024:
            return None
        safe_id = re.sub(r"[^A-Za-z0-9_-]", "_", alert_id)[:64] or uuid.uuid4().hex[:8]
        dest = EVIDENCE_DIR / f"{safe_id}.jpg"
        dest.write_bytes(raw)
        return f"/evidence/{dest.name}"
    except Exception as exc:
        logger.debug("Evidence JPEG save skipped for %s: %s", alert_id, exc)
        return None


async def handle_telegram_resolve(alert_id: str, actor: str) -> bool:
    resolved = sim.resolve_alert(alert_id, resolved_by=actor)
    if resolved is not None:
        await db.mark_alert_resolved(alert_id, actor)
        await broadcast_now()
        return True
    return False


async def handle_telegram_dispatch(alert_id: str, actor: str) -> str:
    reply = sim.dispatch_foreman_to_alert(alert_id, actor=actor)
    await broadcast_now()
    return reply


async def handle_telegram_lockdown(alert_id: str, actor: str) -> str:
    reply = sim.lockdown_site(alert_id=alert_id, actor=actor)
    await broadcast_now()
    return reply


async def handle_telegram_text(text: str, actor: str) -> str:
    reply = sim.handle_boss_text_from_telegram(text, actor=actor)
    trigger_llm_preempt()
    await broadcast_now()
    return reply


def build_telegram_status_text() -> str:
    s = sim.build_snapshot()
    open_cnt = sum(1 for a in s.alerts if not a.resolved)
    total_loss = s.finance.downtime_loss_kgs + s.finance.theft_risk_kgs
    return (
        f"🏗 <b>SiteTwin AI — Сводка ({s.time})</b>\n"
        f"Защита AI: <b>{'ВКЛ 🟢' if s.sitetwin_enabled else 'ВЫКЛ 🔴'}</b>\n"
        f"КПД смены: <b>{s.finance.shift_efficiency_pct}%</b>\n"
        f"КПП: <b>{'ЗАКРЫТ 🔒' if s.doors.kpp_locked else 'Открыт'}</b> | "
        f"Склад №1: <b>{'Открыт' if s.doors.warehouse_door_open else 'ЗАКРЫТ 🔒'}</b>\n"
        f"Людей: <b>{s.attendance.camera_count}/{s.attendance.payroll_count}</b>\n"
        f"Газоблок: <b>{s.inventory.pallets.actual}/{s.inventory.pallets.invoice}</b>\n"
        f"Потери смены: <b>{total_loss:,} сом</b>\n"
        f"Сэкономлено с AI: <b>{s.finance.saved_today_kgs:,} сом</b>\n"
        f"Открытых алертов: <b>{open_cnt}</b>"
    ).replace(",", " ")


tg_bot = TelegramForemanBot(
    on_resolve=handle_telegram_resolve,
    on_dispatch_foreman=handle_telegram_dispatch,
    on_lockdown=handle_telegram_lockdown,
    on_text_command=handle_telegram_text,
    on_status_request=build_telegram_status_text,
)


def _on_sim_new_alert(alert: AlertItem) -> None:
    try:
        loop = asyncio.get_running_loop()
        loop.create_task(db.upsert_alert(alert))
    except RuntimeError:
        pass


sim.on_new_alert = _on_sim_new_alert


def trigger_llm_preempt() -> None:
    """Wake the LLM loop immediately and cancel any stale in-flight request."""
    global llm_generation, llm_inflight_task
    llm_generation += 1
    if llm_inflight_task is not None and not llm_inflight_task.done():
        llm_inflight_task.cancel()
    llm_wake_event.set()


async def broadcast_now() -> None:
    if not ws_clients:
        return
    sim.edge.telegram_connected = tg_bot.connected
    payload = sim.build_snapshot().model_dump_json()
    sim.record_ws_bytes(len(payload.encode("utf-8")))
    dead: list[WebSocket] = []
    for ws in list(ws_clients):
        try:
            await ws.send_text(payload)
        except Exception:
            dead.append(ws)
    for ws in dead:
        ws_clients.discard(ws)


async def sim_loop() -> None:
    """10 Hz physics engine + 5 Hz WebSocket broadcast (smooth walking, still ~99% less than RTSP)."""
    dt = 0.1
    subtick = 0
    try:
        while True:
            sim.step(dt)
            subtick += 1
            if subtick % 2 == 0:
                await broadcast_now()
            await asyncio.sleep(dt)
    except asyncio.CancelledError:
        pass


async def llm_loop() -> None:
    global llm_inflight_task, llm_generation
    try:
        await asyncio.wait_for(llm_wake_event.wait(), timeout=6.0)
    except asyncio.TimeoutError:
        pass
    except asyncio.CancelledError:
        return

    try:
        while True:
            llm_wake_event.clear()
            if sim.mode == "simulation":
                my_gen = llm_generation
                ctx = sim.get_llm_context()
                engine = sim.llm_engine
                sim.edge.llm_busy = True
                await broadcast_now()

                llm_inflight_task = asyncio.create_task(brain.decide_batch(ctx, engine=engine))
                try:
                    result = await llm_inflight_task
                    if my_gen == llm_generation:
                        sim.apply_llm_decisions(result)
                        await broadcast_now()
                except asyncio.CancelledError:
                    sim.edge.llm_busy = False
                    if my_gen != llm_generation:
                        continue
                    raise
                except Exception as exc:
                    sim.edge.llm_busy = False
                    logger.warning("LLM batch loop error: %s", exc)

            try:
                await asyncio.wait_for(
                    llm_wake_event.wait(),
                    timeout=settings.llm_tick_interval_sec,
                )
            except asyncio.TimeoutError:
                pass
    except asyncio.CancelledError:
        if llm_inflight_task is not None and not llm_inflight_task.done():
            llm_inflight_task.cancel()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await db.connect()
    for a in sim.alerts:
        await db.upsert_alert(a)
    saved_room = load_room_config()
    if saved_room and saved_room.objects:
        sim.apply_room_scan(saved_room.room_name, [o.model_dump() for o in saved_room.objects])
    await tg_bot.start()
    sim.edge.telegram_connected = tg_bot.connected
    bg_tasks.append(asyncio.create_task(sim_loop()))
    bg_tasks.append(asyncio.create_task(llm_loop()))
    logger.info("SiteTwin AI server online at http://localhost:%s", settings.port)
    yield
    for t in bg_tasks:
        t.cancel()
    await asyncio.gather(*bg_tasks, return_exceptions=True)
    bg_tasks.clear()
    await tg_bot.stop()
    await brain.close()
    await db.close()


app = FastAPI(
    title="SiteTwin AI — Command Center API",
    version="3.1.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/api/health")
async def health() -> Dict[str, Any]:
    return {
        "status": "ok",
        "version": "3.1.0",
        "mode": sim.mode,
        "sitetwin_enabled": sim.sitetwin_enabled,
        "llm_engine": sim.llm_engine,
        "telegram_connected": tg_bot.connected,
        "ws_clients": len(ws_clients),
        "replay_frames": len(sim.replay_buffer),
        "has_cv_video": (DEMO_MEDIA_DIR / "annotated.mp4").exists(),
        "has_cv_timeline": (DEMO_DATA_DIR / "cv_timeline.json").exists(),
    }


@app.get("/api/state")
async def get_state() -> Dict[str, Any]:
    sim.edge.telegram_connected = tg_bot.connected
    return sim.build_snapshot().model_dump()


@app.get("/api/replay")
async def get_replay() -> Dict[str, Any]:
    frames = list(sim.replay_buffer)
    return {"count": len(frames), "frames": frames}


@app.post("/api/control/sitetwin")
async def toggle_sitetwin(req: ToggleSiteTwinRequest) -> Dict[str, Any]:
    sim.set_sitetwin(req.enabled)
    trigger_llm_preempt()
    await broadcast_now()
    return {"ok": True, "sitetwin_enabled": sim.sitetwin_enabled}


@app.post("/api/control/mode")
async def set_mode(req: SetModeRequest) -> Dict[str, Any]:
    sim.mode = req.mode
    if req.mode == "simulation":
        trigger_llm_preempt()
    await broadcast_now()
    return {"ok": True, "mode": sim.mode}


@app.post("/api/control/llm-engine")
async def set_llm_engine(req: SetLlmEngineRequest) -> Dict[str, Any]:
    sim.llm_engine = req.engine
    trigger_llm_preempt()
    await broadcast_now()
    return {"ok": True, "llm_engine": sim.llm_engine}


@app.post("/api/control/night")
async def set_night(req: SetNightRequest) -> Dict[str, Any]:
    sim.set_night(req.is_night)
    trigger_llm_preempt()
    await broadcast_now()
    return {"ok": True, "is_night": sim.is_night}


@app.post("/api/control/weather")
async def set_weather(req: SetWeatherRequest) -> Dict[str, Any]:
    sim.set_weather(req.weather)
    trigger_llm_preempt()
    await broadcast_now()
    return {"ok": True, "weather": sim.weather}


@app.post("/api/control/event")
async def trigger_event(req: GodEventRequest) -> Dict[str, Any]:
    sim.trigger_god_event(req.event_type, req.prompt)
    if req.event_type in {"reset_shift", "domino_demo"}:
        for a in sim.alerts:
            await db.upsert_alert(a)
    elif req.event_type != "chaos_mode":
        trigger_llm_preempt()
    await broadcast_now()
    return {"ok": True, "event_type": req.event_type, "active_event": sim.active_event}


@app.post("/api/control/boss-order")
async def boss_order(req: BossOrderRequest) -> Dict[str, Any]:
    msg = sim.apply_boss_order(req.order, actor="Главный (Web)")
    await broadcast_now()
    return {"ok": True, "order": req.order, "message": msg}


@app.post("/api/control/doors")
async def update_doors(req: DoorsUpdateRequest) -> Dict[str, Any]:
    doors = sim.update_doors(
        kpp_locked=req.kpp_locked,
        warehouse_door_open=req.warehouse_door_open,
        warehouse_locked=req.warehouse_locked,
        actor="3D Клик",
    )
    await broadcast_now()
    return {"ok": True, "doors": doors.model_dump()}


@app.post("/api/control/tg-rules")
async def update_tg_rules(req: TelegramRules) -> Dict[str, Any]:
    sim.tg_rules = req
    await broadcast_now()
    return {"ok": True, "tg_rules": sim.tg_rules.model_dump()}


@app.post("/api/control/llm-now")
async def trigger_llm_now() -> Dict[str, Any]:
    trigger_llm_preempt()
    return {"ok": True}


# --- Worker Commands & Manual Control ---

@app.post("/api/workers/{worker_id}/command")
async def command_worker(worker_id: str, req: WorkerCommandRequest) -> Dict[str, Any]:
    if not sim.command_worker(worker_id, req.message):
        raise HTTPException(status_code=404, detail="Worker not found")
    trigger_llm_preempt()
    await broadcast_now()
    return {"ok": True, "worker_id": worker_id}


@app.post("/api/workers/{worker_id}/manual")
async def toggle_worker_manual(worker_id: str, req: WorkerManualToggleRequest) -> Dict[str, Any]:
    if not sim.set_worker_manual(worker_id, req.enabled):
        raise HTTPException(status_code=404, detail="Worker not found")
    await broadcast_now()
    return {"ok": True, "worker_id": worker_id, "manual_control": req.enabled}


@app.post("/api/workers/{worker_id}/move")
async def move_worker_manual(worker_id: str, req: WorkerMoveRequest) -> Dict[str, Any]:
    ok, status = sim.move_worker_manual(worker_id, req.x, req.z, direct=req.direct)
    if not ok:
        raise HTTPException(status_code=404, detail="Worker not found")
    await broadcast_now()
    return {"ok": True, "status": status}


@app.post("/api/workers/{worker_id}/action")
async def action_worker_manual(worker_id: str, req: WorkerManualActionRequest) -> Dict[str, Any]:
    res = sim.manual_worker_action(worker_id, req.action, zone=req.zone)
    await broadcast_now()
    return res


# --- Alerts & Telegram Bridge ---

@app.post("/api/alerts/{alert_id}/resolve")
async def resolve_alert(alert_id: str, req: ResolveAlertRequest | None = None) -> Dict[str, Any]:
    actor = req.resolved_by if req else "Web Dashboard"
    resolved = sim.resolve_alert(alert_id, resolved_by=actor)
    if resolved is None:
        return {"ok": False, "message": "Already resolved or not found"}
    await db.mark_alert_resolved(alert_id, actor)
    await broadcast_now()
    return {"ok": True, "alert": resolved.model_dump()}


@app.post("/api/alerts/{alert_id}/dispatch")
async def dispatch_alert_foreman(alert_id: str) -> Dict[str, Any]:
    reply = sim.dispatch_foreman_to_alert(alert_id, actor="Главный (Web)")
    await broadcast_now()
    return {"ok": True, "message": reply}


@app.post("/api/alerts/{alert_id}/screenshot")
async def upload_alert_screenshot(alert_id: str, req: AlertScreenshotRequest) -> Dict[str, Any]:
    """Receive synchronous camera JPEG capture, save evidence to disk, and forward to Telegram."""
    target = next((a for a in sim.alerts if a.id == alert_id), None)
    if target is None:
        raise HTTPException(status_code=404, detail="Alert not found")
    evidence_url = _save_evidence_jpeg(alert_id, req.image_base64)
    if target.telegram_sent:
        return {"ok": True, "telegram_sent": True, "dedup": True, "evidence_url": evidence_url}
    if not sim.should_notify_telegram(target):
        return {"ok": True, "telegram_sent": False, "filtered": True, "evidence_url": evidence_url}

    sent = await tg_bot.send_alert(target, image_base64=req.image_base64, force=False)
    if sent:
        target.telegram_sent = True
        await db.mark_alert_telegram_sent(alert_id)
        await broadcast_now()
    return {"ok": True, "telegram_sent": sent, "evidence_url": evidence_url}


@app.post("/api/alerts/{alert_id}/send-telegram")
async def manual_send_alert_telegram(alert_id: str, req: AlertScreenshotRequest | None = None) -> Dict[str, Any]:
    target = next((a for a in sim.alerts if a.id == alert_id), None)
    if target is None:
        raise HTTPException(status_code=404, detail="Alert not found")
    img = req.image_base64 if req else None
    evidence_url = _save_evidence_jpeg(alert_id, img)
    sent = await tg_bot.send_alert(target, image_base64=img, force=True)
    if sent:
        target.telegram_sent = True
        await db.mark_alert_telegram_sent(alert_id)
        await broadcast_now()
    return {"ok": True, "telegram_sent": sent, "telegram_connected": tg_bot.connected, "evidence_url": evidence_url}


@app.get("/api/evidence")
async def list_evidence_snapshots(limit: int = 50) -> Dict[str, Any]:
    """List saved alert JPEG evidence frames stored in backend/data/evidence/."""
    cap = max(1, min(limit, 200))
    files = sorted(
        (p for p in EVIDENCE_DIR.glob("*.jpg") if p.is_file()),
        key=lambda p: p.stat().st_mtime,
        reverse=True,
    )[:cap]
    items = []
    for p in files:
        st = p.stat()
        items.append(
            {
                "alert_id": p.stem,
                "filename": p.name,
                "url": f"/evidence/{p.name}",
                "size_kb": round(st.st_size / 1024, 1),
                "created_at": datetime.fromtimestamp(st.st_mtime).strftime("%Y-%m-%d %H:%M:%S"),
            }
        )
    return {"ok": True, "count": len(items), "items": items}


@app.post("/api/cv/trigger-alert")
async def cv_trigger_alert(req: CvTriggerAlertRequest) -> Dict[str, Any]:
    """Push real video/canvas frame from CV Video mode straight to the boss's Telegram."""
    evidence_url = _save_evidence_jpeg(req.id, req.image_base64)
    if not sim.sitetwin_enabled or not sim.tg_rules.cv_events:
        return {"ok": True, "telegram_sent": False, "filtered": True, "evidence_url": evidence_url}
    cam_id = camera_for_zone(req.zone, req.x, req.z)
    alert = AlertItem(
        id=req.id,
        time=sim.build_snapshot().time,
        severity=req.severity,
        category=req.category,
        camera_id=cam_id,  # type: ignore[assignment]
        zone=req.zone,
        x=req.x,
        z=req.z,
        title=req.title,
        ai_summary=req.ai_summary,
        resolved=False,
    )
    sent = await tg_bot.send_alert(
        alert,
        image_base64=req.image_base64,
        force=False,
        source_label="CV Камера (Xiaomi Mi 12T • YOLO11m)",
    )
    return {"ok": True, "telegram_sent": sent, "evidence_url": evidence_url}


@app.get("/api/cv/status")
async def cv_status() -> Dict[str, Any]:
    mp4 = DEMO_MEDIA_DIR / "annotated.mp4"
    webm = DEMO_MEDIA_DIR / "annotated.webm"
    tl = DEMO_DATA_DIR / "cv_timeline.json"
    video_url = None
    if mp4.exists():
        video_url = "/demo/annotated.mp4"
    elif webm.exists():
        video_url = "/demo/annotated.webm"
    return {
        "has_video": video_url is not None,
        "video_url": video_url,
        "has_timeline": tl.exists(),
        "timeline_url": "/api/cv/timeline" if tl.exists() else None,
    }


@app.get("/api/cv/timeline")
async def cv_timeline() -> JSONResponse:
    tl = DEMO_DATA_DIR / "cv_timeline.json"
    if not tl.exists():
        raise HTTPException(status_code=404, detail="cv_timeline.json not generated yet")
    data = json.loads(tl.read_text(encoding="utf-8"))
    return JSONResponse(content=data)


@app.post("/api/cv/upload")
async def cv_upload(
    video: UploadFile | None = File(default=None),
    timeline: UploadFile | None = File(default=None),
) -> Dict[str, Any]:
    saved: list[str] = []
    if video is not None:
        ext = ".webm" if (video.filename or "").lower().endswith(".webm") else ".mp4"
        dest = DEMO_MEDIA_DIR / f"annotated{ext}"
        dest.write_bytes(await video.read())
        saved.append(dest.name)
    if timeline is not None:
        raw = await timeline.read()
        json.loads(raw.decode("utf-8"))
        dest = DEMO_DATA_DIR / "cv_timeline.json"
        dest.write_bytes(raw)
        saved.append(dest.name)
    return {"ok": True, "saved": saved}


# --- Interactive AI Room Scanner & Twin Builder ---

@app.post("/api/scanner/analyze", response_model=ScanAnalyzeResponse)
async def scanner_analyze(req: ScanAnalyzeRequest) -> ScanAnalyzeResponse:
    try:
        return await analyze_room_image(req)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Ошибка анализа кадра: {exc}")


@app.get("/api/scanner/config")
async def scanner_get_config() -> Dict[str, Any]:
    cfg = load_room_config()
    return {"exists": cfg is not None, "config": cfg.model_dump() if cfg else None}


@app.post("/api/scanner/save")
async def scanner_save_config(cfg: RoomSceneConfig, apply_to_twin: bool = True) -> Dict[str, Any]:
    saved = save_room_config(cfg)
    summary = "Профиль комнаты сохранен"
    if apply_to_twin:
        summary = sim.apply_room_scan(saved.room_name, [o.model_dump() for o in saved.objects])

    # Auto-sync mapped ROI polygons to cv/roi_config.json for future YOLO video runs!
    roi_path = ROOT_DIR / "cv" / "roi_config.json"
    if roi_path.exists():
        try:
            roi = json.loads(roi_path.read_text(encoding="utf-8"))
            pallets_n = sum(1 for o in saved.objects if o.role == "pallet")
            rebar_n = sum(1 for o in saved.objects if o.role == "rebar")
            if pallets_n > 0:
                roi.setdefault("invoice", {})["pallets"] = pallets_n
            if rebar_n > 0:
                roi.setdefault("invoice", {})["rebar_bundles"] = rebar_n
            for o in saved.objects:
                x, y, w, h = o.box
                poly = [
                    [round(x, 4), round(y, 4)],
                    [round(x + w, 4), round(y, 4)],
                    [round(x + w, 4), round(y + h, 4)],
                    [round(x, 4), round(y + h, 4)],
                ]
                if o.role == "warehouse":
                    roi.setdefault("zones", {})["warehouse_1"] = poly
                elif o.role == "work_zone":
                    roi.setdefault("zones", {})["site_work"] = poly
                elif o.role == "kpp_door":
                    cx = round(x + w * 0.5, 4)
                    roi["kpp_line"] = [[cx, round(y, 4)], [cx, round(y + h, 4)]]
            roi_path.write_text(json.dumps(roi, ensure_ascii=False, indent=2), encoding="utf-8")
        except Exception as exc:
            logger.debug("Optional ROI sync skipped: %s", exc)

    await broadcast_now()
    return {"ok": True, "summary": summary, "config": saved.model_dump()}


@app.delete("/api/scanner/config")
async def scanner_clear_config() -> Dict[str, Any]:
    if ROOM_CONFIG_PATH.exists():
        ROOM_CONFIG_PATH.unlink()
    sim.clear_room_scan()
    await broadcast_now()
    return {"ok": True}


@app.get("/api/scanner/ipcam-snapshot")
async def scanner_ipcam_snapshot(url: str) -> Response:
    """CORS-free single JPEG frame grabber for Xiaomi IP Webcam (USB/Wi-Fi)."""
    try:
        jpeg = await fetch_ipcam_jpeg(url)
        return Response(
            content=jpeg,
            media_type="image/jpeg",
            headers={"Cache-Control": "no-store"},
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc))


@app.post("/api/scanner/save-recording")
async def scanner_save_recording(video: UploadFile = File(...)) -> Dict[str, Any]:
    """Save recorded room clip from browser MediaRecorder directly into cv/raw_cam.*"""
    raw = await video.read()
    ext = ".mp4" if (video.filename or "").lower().endswith(".mp4") else ".webm"
    dest = ROOT_DIR / "cv" / f"raw_cam{ext}"
    dest.parent.mkdir(parents=True, exist_ok=True)
    dest.write_bytes(raw)
    size_mb = round(len(raw) / (1024 * 1024), 2)
    return {"ok": True, "path": str(dest), "filename": dest.name, "size_mb": size_mb}


@app.post("/api/report/generate", response_model=ShiftReportResponse)
async def generate_report(req: ReportRequest | None = None) -> ShiftReportResponse:
    snap = sim.build_snapshot().model_dump()
    md, provider, ms = await brain.generate_executive_report(snap, engine=sim.llm_engine)
    rep_id = f"REP-{uuid.uuid4().hex[:6].upper()}"
    gen_at = datetime.now().strftime("%Y-%m-%d %H:%M:%S")
    sent = False
    if req and req.send_telegram:
        sent = await tg_bot.send_report(md)

    kpi = {
        "time": snap["time"],
        "efficiency_pct": snap["finance"]["shift_efficiency_pct"],
        "downtime_loss_kgs": snap["finance"]["downtime_loss_kgs"],
        "theft_risk_kgs": snap["finance"]["theft_risk_kgs"],
        "saved_today_kgs": snap["finance"]["saved_today_kgs"],
        "pallets_actual": snap["inventory"]["pallets"]["actual"],
        "pallets_invoice": snap["inventory"]["pallets"]["invoice"],
        "payroll_count": snap["attendance"]["payroll_count"],
        "camera_count": snap["attendance"]["camera_count"],
    }
    await db.save_report(rep_id, gen_at, provider, ms, md, kpi, sent)
    return ShiftReportResponse(
        id=rep_id,
        generated_at=gen_at,
        provider=provider,
        latency_ms=ms,
        summary_markdown=md,
        kpi=kpi,
        telegram_sent=sent,
    )


@app.post("/api/report/send-telegram")
async def send_existing_report(body: Dict[str, str]) -> Dict[str, Any]:
    md = body.get("summary_markdown", "").strip()
    if not md:
        raise HTTPException(status_code=400, detail="Empty report")
    sent = await tg_bot.send_report(md)
    return {"ok": True, "telegram_sent": sent, "telegram_connected": tg_bot.connected}


@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket) -> None:
    await ws.accept()
    ws_clients.add(ws)
    try:
        sim.edge.telegram_connected = tg_bot.connected
        await ws.send_text(sim.build_snapshot().model_dump_json())
        while True:
            msg = await ws.receive_text()
            if msg == "ping":
                await ws.send_text('{"type":"pong"}')
    except (WebSocketDisconnect, Exception):
        pass
    finally:
        ws_clients.discard(ws)


app.mount("/demo", StaticFiles(directory=str(DEMO_MEDIA_DIR)), name="demo")
app.mount("/evidence", StaticFiles(directory=str(EVIDENCE_DIR)), name="evidence")

if FRONTEND_DIST_DIR.exists():
    assets_dir = FRONTEND_DIST_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        candidate = FRONTEND_DIST_DIR / full_path
        if full_path and candidate.exists() and candidate.is_file():
            return FileResponse(str(candidate))
        index = FRONTEND_DIST_DIR / "index.html"
        if index.exists():
            return FileResponse(str(index))
        raise HTTPException(status_code=404, detail="Frontend build missing")
