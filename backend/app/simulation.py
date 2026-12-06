from __future__ import annotations

import copy
import math
import time
from collections import deque
from dataclasses import dataclass, field
from typing import Any, Callable, Deque, Dict, List, Optional, Tuple

from .llm_brain import BatchDecisionResult, clamp_thought
from .models import (
    AgentLogItem,
    AlertCategoryType,
    AlertItem,
    AttendanceRecord,
    AttendanceState,
    CraneState,
    CustomTwinObject,
    EdgeStatus,
    FinanceState,
    HeatmapState,
    InventoryItem,
    InventoryState,
    LlmEngineType,
    ModeType,
    SeverityType,
    SiteDoorsState,
    TelegramRules,
    TruckState,
    WeatherType,
    WorkerState,
    WorldSnapshot,
)
from .waypoints import (
    Point,
    camera_for_zone,
    clamp_direct_move,
    find_path,
    is_inside_bytovka,
    is_inside_warehouse,
    zone_point,
)


def _fmt_shift_time(shift_minutes: float) -> str:
    total = int(8 * 60 + max(0.0, shift_minutes)) % (24 * 60)
    hh = total // 60
    mm = total % 60
    return f"{hh:02d}:{mm:02d}"


def _infer_zone(x: float, z: float) -> str:
    if is_inside_warehouse(x, z):
        return "warehouse_1"
    if is_inside_bytovka(x, z):
        return "bytovka"
    if x >= 13.0:
        return "gate_outside"
    if x >= 8.8 and z <= 0.5:
        return "gate_kpp"
    if x <= -4.5 and z >= 9.5:
        return "smoke_zone"
    if -4.0 <= x <= 6.5 and z <= -8.5:
        return "warehouse_2"
    if x >= 1.5 and z >= 1.5:
        return "site_work"
    return "patrol_center"


@dataclass
class _WorkerRuntime:
    state: WorkerState
    path: List[Point] = field(default_factory=list)
    speed: float = 2.6
    home_offset: Point = (0.0, 0.0)
    steal_phase: int = 0  # 0=going to WH1, 1=carrying to gate_outside
    violation_accum: float = 0.0
    scold_cooldown: float = 0.0
    last_alert_ts: float = 0.0
    manual_move_ts: float = 0.0


class SiteSimulation:
    """
    Deterministic 10Hz physical twin engine with:
      - Interior rooms (Warehouse #1 covered hangar, Bytovka office) & lockable doors
      - Manual worker control (WASD + RTS ground click + direct action buttons)
      - Boss scenarios & whole-brigade orders
      - Pre-seeded RAM Replay buffer (08:00 -> 08:35)
      - Granular Telegram alert routing rules
    """

    def __init__(self) -> None:
        self.tick_count: int = 0
        self.mode: ModeType = "simulation"
        self.sitetwin_enabled: bool = True
        self.llm_engine: LlmEngineType = "auto"
        self.shift_minutes: float = 35.0
        self.is_night: bool = False
        self.weather: WeatherType = "clear"
        self.active_event: Optional[str] = "Опоздание крановщика Эрлана (30 мин) — затор КамАЗа на КПП"
        self.domino_active: bool = True
        self.inspection_active: bool = False
        self.inspection_timer: float = 0.0

        self.doors = SiteDoorsState(
            kpp_locked=False,
            warehouse_door_open=True,
            warehouse_locked=False,
        )
        self.tg_rules = TelegramRules(
            helmets=True,
            theft=True,
            idle_phone=False,
            cv_events=True,
        )

        self.pallets_actual: int = 17
        self.pallets_invoice: int = 20
        self.rebar_actual: int = 8
        self.rebar_invoice: int = 8
        self.custom_room_name: Optional[str] = None
        self.custom_objects: List[CustomTwinObject] = []

        self.downtime_loss_kgs: float = 14500.0
        self.theft_risk_kgs: float = 24000.0
        self.saved_today_kgs: float = 38500.0
        self.shift_efficiency_pct: float = 68.0

        self.crane = CraneState(
            angle_rad=1.24,
            trolley_pos=0.65,
            hook_depth=0.35,
            status="idle_late_operator",
        )
        self.truck = TruckState(
            x=14.0,
            z=-6.0,
            rot_y=-math.pi / 2,
            state="blocked_gate",
            barrier_open=False,
            cargo_pallets=4,
        )
        self.edge = EdgeStatus(
            online=True,
            llm_provider="Rules Engine (Ready)",
            latency_ms=11,
            bandwidth_kbps=2.8,
            rtsp_baseline_kbps=4200.0,
            telegram_connected=False,
            llm_busy=False,
        )
        self.heatmap = HeatmapState(
            site_work=0.55,
            warehouse_1=0.40,
            gate_kpp=0.65,
            smoke_zone=0.92,
        )

        self.workers: Dict[str, _WorkerRuntime] = {}
        self.alerts: List[AlertItem] = []
        self.agent_logs: List[AgentLogItem] = []
        self._alert_seq: int = 104
        self._log_seq: int = 14
        self._unload_accum: float = 0.0
        self._replay_accum: float = 0.0
        self._last_theft_alert_ts: float = 0.0
        self._last_packet_sizes: Deque[Tuple[float, int]] = deque(maxlen=40)

        self.replay_buffer: Deque[Dict[str, Any]] = deque(maxlen=420)
        self.pending_direct_command: Optional[Dict[str, str]] = None
        self.on_new_alert: Optional[Callable[[AlertItem], None]] = None

        self.reset_shift()

    def _wh_passable(self) -> bool:
        return self.doors.warehouse_door_open and not self.doors.warehouse_locked

    def should_notify_telegram(self, alert: AlertItem) -> bool:
        """Strictly honors SiteTwin ON/OFF toggle and user's Telegram rules."""
        if not self.sitetwin_enabled:
            return False
        if alert.category == "theft":
            return self.tg_rules.theft
        if alert.category == "helmet":
            return self.tg_rules.helmets
        if alert.category == "idle_phone":
            return self.tg_rules.idle_phone
        return alert.severity in {"high", "critical"}

    def _build_attendance(self, shift_min: Optional[float] = None) -> AttendanceState:
        sm = self.shift_minutes if shift_min is None else shift_min
        erlan_arrived = sm >= 30.0
        bakyt_arrived = sm >= 4.0
        records = [
            AttendanceRecord(
                id="azamat", name="Азамат", role="Бригадир",
                plan="08:00", actual="07:55", late_min=0, present=True,
            ),
            AttendanceRecord(
                id="bakyt", name="Бакыт", role="Каменщик",
                plan="08:00", actual="08:04" if bakyt_arrived else "—",
                late_min=4 if bakyt_arrived else int(sm), present=bakyt_arrived,
            ),
            AttendanceRecord(
                id="erlan", name="Эрлан", role="Крановщик",
                plan="08:00", actual="08:30" if erlan_arrived else "Опаздывает",
                late_min=30 if erlan_arrived else int(sm), present=erlan_arrived,
            ),
            AttendanceRecord(
                id="timur", name="Тимур", role="Кладовщик",
                plan="08:00", actual="08:00", late_min=0, present=True,
            ),
            AttendanceRecord(
                id="nurlan", name="Нурлан", role="Разнорабочий",
                plan="08:00", actual="НЕТ НА КПП", late_min=int(max(35, sm)), present=False,
            ),
        ]
        cam_count = sum(1 for r in records if r.present)
        return AttendanceState(
            payroll_count=5,
            camera_count=cam_count,
            ghost_workers=["Нурлан (не прошел КПП)"],
            records=records,
        )

    def reset_shift(self) -> None:
        self.tick_count = 0
        self.shift_minutes = 35.0
        self.is_night = False
        self.weather = "clear"
        self.sitetwin_enabled = True
        self.domino_active = True
        self.inspection_active = False
        self.inspection_timer = 0.0
        self.active_event = "Опоздание крановщика Эрлана (30 мин) — затор КамАЗа на КПП"

        self.doors = SiteDoorsState(
            kpp_locked=False,
            warehouse_door_open=True,
            warehouse_locked=False,
        )

        self.pallets_actual = 17
        self.pallets_invoice = 20
        self.rebar_actual = 8
        self.rebar_invoice = 8

        self.downtime_loss_kgs = 14500.0
        self.theft_risk_kgs = 24000.0
        self.saved_today_kgs = 38500.0
        self.shift_efficiency_pct = 68.0

        self.crane = CraneState(
            angle_rad=1.24, trolley_pos=0.65, hook_depth=0.35, status="idle_late_operator"
        )
        self.truck = TruckState(
            x=14.0, z=-6.0, rot_y=-math.pi / 2, state="blocked_gate",
            barrier_open=False, cargo_pallets=4,
        )
        self.heatmap = HeatmapState(
            site_work=0.55, warehouse_1=0.45, gate_kpp=0.65, smoke_zone=0.92
        )

        self.workers = {
            "azamat": _WorkerRuntime(
                state=WorkerState(
                    id="azamat", name="Азамат", role="Бригадир",
                    x=10.8, z=-2.5, rot_y=-1.2,
                    target_zone="gate_kpp", action="UNLOAD_TRUCK", target_worker_id=None,
                    helmet=True, energy=88, discipline=95, stress=28, late_min=0,
                    schedule="08:00–17:00",
                    thought="Проверяю КПП, КамАЗ ждет крановщика Эрлана",
                    memory=[
                        "07:55 Открыл смену на КПП",
                        "08:12 Зафиксирован простой КамАЗа на въезде",
                        "08:30 Эрлан прибыл с опозданием 30 мин",
                    ],
                ),
                speed=3.2,
                home_offset=(0.0, 0.0),
            ),
            "bakyt": _WorkerRuntime(
                state=WorkerState(
                    id="bakyt", name="Бакыт", role="Каменщик",
                    x=-8.5, z=12.0, rot_y=0.8,
                    target_zone="smoke_zone", action="SMOKE_BREAK", target_worker_id=None,
                    helmet=False, energy=28, discipline=40, stress=15, late_min=4,
                    schedule="08:00–17:00",
                    thought="Азамат на КПП, сниму каску в тени",
                    memory=[
                        "08:04 Прошел КПП (+4 мин)",
                        "08:15 Получил задачу на кладку газоблока",
                        "08:28 Почувствовал усталость, ушел за бытовку",
                    ],
                ),
                speed=2.6,
                home_offset=(0.7, 0.3),
                violation_accum=12.0,
            ),
            "erlan": _WorkerRuntime(
                state=WorkerState(
                    id="erlan", name="Эрлан", role="Крановщик",
                    x=7.2, z=-2.1, rot_y=-1.6,
                    target_zone="crane_base", action="WORK_SITE", target_worker_id=None,
                    helmet=True, energy=74, discipline=58, stress=44, late_min=30,
                    schedule="08:00–17:00",
                    thought="Опоздал в пробке, бегу запускать кран",
                    memory=[
                        "08:00 Не явился к началу смены",
                        "08:30 Зафиксирован на КПП (+30 мин)",
                        "08:31 Простой КамАЗа на 14 500 сом",
                    ],
                ),
                speed=2.7,
                home_offset=(0.0, 0.0),
            ),
            "timur": _WorkerRuntime(
                state=WorkerState(
                    id="timur", name="Тимур", role="Кладовщик",
                    # Placed INSIDE the new covered Warehouse #1 room so CAM-02 shows him live!
                    x=-11.6, z=-5.9, rot_y=2.8,
                    target_zone="warehouse_1", action="WORK_SITE", target_worker_id=None,
                    helmet=True, energy=71, discipline=52, stress=22, late_min=0,
                    schedule="08:00–17:00",
                    thought="Считаю газоблок на складе: 17 из 20",
                    memory=[
                        "08:00 Открыл крытый Склад №1",
                        "08:06 Выявлена недостача 3 паллет газоблока",
                        "08:14 Ждет КамАЗ на разгрузку",
                    ],
                ),
                speed=2.6,
                home_offset=(-0.4, 0.2),
            ),
        }

        self._alert_seq = 104
        self.alerts = [
            AlertItem(
                id="ALT-104", time="08:34", severity="high", category="helmet",
                camera_id="cam4", zone="smoke_zone", x=-8.5, z=12.0,
                title="Без каски + курилка",
                ai_summary="Бакыт снял каску в слепой зоне за бытовкой.",
                worker_id="bakyt", resolved=False,
            ),
            AlertItem(
                id="ALT-103", time="08:30", severity="high", category="gate",
                camera_id="cam1", zone="gate_kpp", x=14.0, z=-6.0,
                title="Затор КамАЗа на КПП",
                ai_summary="Опоздание крановщика Эрлана (+30 мин) задержало разгрузку.",
                worker_id="erlan", resolved=False,
            ),
            AlertItem(
                id="ALT-102", time="08:10", severity="medium", category="inventory",
                camera_id="cam2", zone="warehouse_1", x=-11.5, z=-7.2,
                title="Недостача на Складе №1",
                ai_summary="По накладной 20 паллет, по камере CAM-02: 17 (−3 шт.).",
                resolved=False,
            ),
            AlertItem(
                id="ALT-101", time="08:05", severity="medium", category="other",
                camera_id="cam1", zone="gate_kpp", x=11.2, z=-2.5,
                title="«Мертвая душа» в табеле",
                ai_summary="По ведомости 5 чел., КПП прошли 4 (нет Нурлана).",
                resolved=False,
            ),
        ]

        self._log_seq = 14
        self.agent_logs = [
            AgentLogItem(
                id="LOG-14", time="08:34", worker="Бакыт",
                provider="Qwen2.5-7B (Vulkan)", latency_ms=1820,
                text="Усталость 72%, бригадир далеко → SMOKE_BREAK (без каски)",
            ),
            AgentLogItem(
                id="LOG-13", time="08:30", worker="Эрлан",
                provider="Qwen2.5-7B (Vulkan)", latency_ms=1640,
                text="Опоздание +30 мин → затор КамАЗа на КПП",
            ),
            AgentLogItem(
                id="LOG-12", time="08:14", worker="Азамат",
                provider="Qwen2.5-7B (Vulkan)", latency_ms=1510,
                text="КамАЗ встал у шлагбаума → жду крановщика",
            ),
            AgentLogItem(
                id="LOG-11", time="08:06", worker="Тимур",
                provider="CAM-02 Inventory", latency_ms=42,
                text="Сверка внутри Склада №1: 17 из 20 паллет",
            ),
        ]

        self._seed_replay_history()

    def _seed_replay_history(self) -> None:
        self.replay_buffer.clear()
        live_snap = self.build_snapshot().model_dump()
        steps = 70
        for i in range(steps):
            m = (i / (steps - 1)) * 35.0
            t_str = _fmt_shift_time(m)
            s = copy.deepcopy(live_snap)
            s["tick"] = -(steps - i)
            s["time"] = t_str
            s["shift_minutes"] = round(m, 1)
            s["attendance"] = self._build_attendance(m).model_dump()

            tx = 22.0 - (m / 10.0) * 6.0 if m < 10.0 else 14.0
            s["truck"]["x"] = round(tx, 2)
            s["truck"]["state"] = "approaching" if m < 10.0 else "blocked_gate"
            s["domino_active"] = m >= 12.0

            s["finance"]["downtime_loss_kgs"] = int(max(0, (m - 10.0) / 25.0) * 14500)
            s["finance"]["theft_risk_kgs"] = 24000 if m >= 6.0 else 0
            s["finance"]["saved_today_kgs"] = int((m / 35.0) * 38500)
            s["finance"]["shift_efficiency_pct"] = int(88 - (m / 35.0) * 20)

            s["heatmap"] = {
                "site_work": round(0.82 - (m / 35.0) * 0.27, 2),
                "warehouse_1": round(0.28 + (m / 35.0) * 0.17, 2),
                "gate_kpp": round(0.15 + max(0.0, (m - 10.0) / 25.0) * 0.50, 2),
                "smoke_zone": round(0.12 + max(0.0, (m - 22.0) / 13.0) * 0.80, 2),
            }

            for w in s["workers"]:
                if w["id"] == "azamat":
                    prog = min(1.0, m / 18.0)
                    w["x"] = round(2.5 + prog * 8.3, 2)
                    w["z"] = round(3.0 - prog * 5.5, 2)
                    w["thought"] = "Открываю смену, проверяю табель" if m < 12 else "КамАЗ встал на КПП, где Эрлан?"
                elif w["id"] == "bakyt":
                    if m < 22.0:
                        w["x"] = round(5.2 + math.sin(m * 0.4) * 1.1, 2)
                        w["z"] = round(2.4 + math.cos(m * 0.4) * 0.6, 2)
                        w["helmet"] = True
                        w["action"] = "WORK_SITE"
                        w["energy"] = int(90 - m * 2.1)
                        w["thought"] = "Выполняю кладку газоблоков на участке"
                    else:
                        p = (m - 22.0) / 13.0
                        w["x"] = round(5.2 + p * (-8.5 - 5.2), 2)
                        w["z"] = round(2.4 + p * (12.0 - 2.4), 2)
                        w["helmet"] = p < 0.55
                        w["action"] = "SMOKE_BREAK"
                        w["energy"] = int(44 - p * 16)
                        w["thought"] = "Устал, отойду за бытовку" if p < 0.55 else "Азамат на КПП, сниму каску в тени"
                elif w["id"] == "erlan":
                    if m < 30.0:
                        w["x"] = 20.5
                        w["z"] = -2.6
                        w["thought"] = "Стою в пробке на пр. Чуй…"
                    else:
                        p = (m - 30.0) / 5.0
                        w["x"] = round(17.8 + p * (7.2 - 17.8), 2)
                        w["z"] = -2.2
                        w["thought"] = "Опоздал в пробке, бегу запускать кран"
                elif w["id"] == "timur":
                    w["x"] = round(-11.6 + math.sin(m * 0.28) * 1.2, 2)
                    w["z"] = -5.9
                    w["thought"] = "Открываю Склад №1" if m < 8 else "Считаю газоблок на складе: 17 из 20"

            s["alerts"] = [a for a in live_snap["alerts"] if a["time"] <= t_str]
            self.replay_buffer.append(s)

    def _add_memory(self, wid: str, text: str) -> None:
        w = self.workers[wid].state
        w.memory.append(f"{_fmt_shift_time(self.shift_minutes)} {text}")
        if len(w.memory) > 4:
            w.memory = w.memory[-4:]

    def _add_log(self, worker_name: str, provider: str, latency_ms: int, text: str) -> None:
        self._log_seq += 1
        item = AgentLogItem(
            id=f"LOG-{self._log_seq}",
            time=_fmt_shift_time(self.shift_minutes),
            worker=worker_name,
            provider=provider,
            latency_ms=latency_ms,
            text=text,
        )
        self.agent_logs.insert(0, item)
        if len(self.agent_logs) > 24:
            self.agent_logs = self.agent_logs[:24]

    def _emit_alert(
        self,
        severity: SeverityType,
        zone: str,
        x: float,
        z: float,
        title: str,
        ai_summary: str,
        worker_id: Optional[str] = None,
        category: AlertCategoryType = "other",
        allow_duplicate: bool = False,
    ) -> AlertItem:
        if not allow_duplicate:
            for existing in self.alerts:
                if (
                    not existing.resolved
                    and existing.title == title
                    and existing.worker_id == worker_id
                ):
                    existing.x = round(x, 2)
                    existing.z = round(z, 2)
                    existing.zone = zone
                    existing.camera_id = camera_for_zone(zone, x, z)  # type: ignore[assignment]
                    existing.ai_summary = ai_summary
                    return existing

        self._alert_seq += 1
        cam_id = camera_for_zone(zone, x, z)
        alert = AlertItem(
            id=f"ALT-{self._alert_seq}",
            time=_fmt_shift_time(self.shift_minutes),
            severity=severity,
            category=category,
            camera_id=cam_id,  # type: ignore[assignment]
            zone=zone,
            x=round(x, 2),
            z=round(z, 2),
            title=title,
            ai_summary=ai_summary,
            worker_id=worker_id,
            resolved=False,
        )
        self.alerts.insert(0, alert)
        if len(self.alerts) > 20:
            self.alerts = self.alerts[:20]
        if self.on_new_alert is not None:
            self.on_new_alert(alert)
        return alert

    def resolve_alert(self, alert_id: str, resolved_by: str = "Web Dashboard") -> Optional[AlertItem]:
        for alert in self.alerts:
            if alert.id == alert_id and not alert.resolved:
                alert.resolved = True
                alert.resolved_by = resolved_by
                self.saved_today_kgs += 3500
                if alert.worker_id and alert.worker_id in self.workers:
                    wr = self.workers[alert.worker_id]
                    if not wr.state.manual_control:
                        wr.state.helmet = True
                        if wr.state.carrying_pallet and wr.state.action == "STEAL_PALLET":
                            self.pallets_actual = min(self.pallets_invoice, self.pallets_actual + 1)
                        wr.state.carrying_pallet = False
                        wr.steal_phase = 0
                        if wr.state.action in {"SMOKE_BREAK", "USE_PHONE", "STEAL_PALLET"}:
                            wr.state.action = "WORK_SITE"
                            wr.state.thought = "Нарушение устранено, вернулся к работе"
                            self._route_worker_to_zone(alert.worker_id, "site_work")
                    self._add_memory(alert.worker_id, f"Алерт {alert_id} закрыт ({resolved_by})")
                if alert.category == "gate":
                    self.domino_active = False
                    if not self.doors.kpp_locked:
                        self.truck.barrier_open = True
                        if self.truck.state == "blocked_gate":
                            self.truck.state = "entering"
                self._add_log("Система", resolved_by, 12, f"✅ Инцидент {alert_id} ({alert.title}) устранен")
                return alert
        return None

    def dispatch_foreman_to_alert(self, alert_id: str, actor: str = "Босс") -> str:
        """Send Azamat immediately to the violator/location of an alert (from Telegram or UI)."""
        alert = next((a for a in self.alerts if a.id == alert_id), None)
        az = self.workers["azamat"]
        az.state.manual_control = False
        if alert and alert.worker_id and alert.worker_id in self.workers and alert.worker_id != "azamat":
            tw = self.workers[alert.worker_id].state
            az.state.action = "SCOLD_WORKER"
            az.state.target_worker_id = tw.id
            az.state.thought = f"Приказ босса! Бегу к {tw.name}у!"
            self._route_worker_to_zone("azamat", tw.target_zone, exact_point=(tw.x, tw.z))
            self._add_memory("azamat", f"{actor}: выслать к {tw.name}у ({alert_id})")
            self._add_log("Азамат", actor, 10, f"📢 Бригадир выслан к {tw.name}у по алерту {alert_id}")
            return f"Азамат уже бежит к {tw.name}у!"
        if alert:
            az.state.action = "WORK_SITE"
            az.state.thought = f"Иду проверять зону {alert.zone}!"
            self._route_worker_to_zone("azamat", alert.zone, exact_point=(alert.x, alert.z))
            self._add_log("Азамат", actor, 10, f"📢 Азамат направлен в зону {alert.zone}")
            return f"Азамат направлен в зону ({alert.camera_id.upper()})!"
        return "Азамат на патрулировании."

    def lockdown_site(self, alert_id: str = "", actor: str = "Босс") -> str:
        """Lock both KPP barrier and Warehouse #1 roll-up door."""
        self.doors.kpp_locked = True
        self.doors.warehouse_door_open = False
        self.doors.warehouse_locked = True
        self.truck.barrier_open = False
        self.active_event = f"🔒 ПЕРИМЕТР ЗАБЛОКИРОВАН ({actor}): КПП и ворота склада закрыты!"
        self._add_log("Охрана", actor, 8, "🔒 Шлагбаум КПП опущен, ворота Склада №1 заперты")
        return "КПП и ворота Склада №1 заблокированы!"

    def update_doors(
        self,
        *,
        kpp_locked: Optional[bool] = None,
        warehouse_door_open: Optional[bool] = None,
        warehouse_locked: Optional[bool] = None,
        actor: str = "Главный",
    ) -> SiteDoorsState:
        if kpp_locked is not None:
            self.doors.kpp_locked = kpp_locked
            self.truck.barrier_open = not kpp_locked
            if not kpp_locked and self.truck.state == "blocked_gate":
                self.domino_active = False
                self.truck.state = "entering"
                for a in self.alerts:
                    if not a.resolved and a.category == "gate":
                        a.resolved = True
                        a.resolved_by = f"КПП открыт ({actor})"
            self._add_log(
                "КПП", actor, 5,
                "🔒 Шлагбаум КПП заблокирован" if kpp_locked else "🔓 Шлагбаум КПП открыт — КамАЗ заезжает",
            )
        if warehouse_locked is not None:
            self.doors.warehouse_locked = warehouse_locked
            if warehouse_locked:
                self.doors.warehouse_door_open = False
        if warehouse_door_open is not None:
            self.doors.warehouse_door_open = warehouse_door_open
            if warehouse_door_open:
                self.doors.warehouse_locked = False
            self._add_log(
                "Склад №1", actor, 5,
                "🚪 Ворота склада ОТКРЫТЫ" if warehouse_door_open else "🔒 Ворота склада ЗАКРЫТЫ",
            )
        return self.doors.model_copy()

    def _route_worker_to_zone(self, wid: str, zone: str, exact_point: Optional[Point] = None) -> None:
        wr = self.workers[wid]
        wr.state.target_zone = zone
        goal = exact_point if exact_point is not None else zone_point(zone, wr.home_offset)
        wr.path = find_path(
            (wr.state.x, wr.state.z),
            goal,
            warehouse_open=self._wh_passable(),
            kpp_locked=self.doors.kpp_locked,
        )

    # --- Manual Worker Control (Player / Boss sandbox) ---

    def set_worker_manual(self, wid: str, enabled: bool) -> bool:
        if wid not in self.workers:
            return False
        wr = self.workers[wid]
        wr.state.manual_control = enabled
        if enabled:
            wr.path = []
            wr.state.moving = False
            wr.state.thought = "Под ручным управлением босса 🎮"
            self._add_log(wr.state.name, "Ручной режим", 1, "🎮 Игрок взял управление персонажем")
        else:
            wr.state.thought = "Возвращаюсь к работе по ИИ-логике"
            self._add_log(wr.state.name, "ИИ-режим", 1, "🤖 Персонаж возвращен под контроль LLM")
        return True

    def move_worker_manual(self, wid: str, x: float, z: float, direct: bool = False) -> Tuple[bool, str]:
        if wid not in self.workers:
            return False, "Worker not found"
        wr = self.workers[wid]
        ws = wr.state
        ws.manual_control = True

        if direct:
            nx, nz = clamp_direct_move(
                ws.x, ws.z, x, z,
                warehouse_open=self._wh_passable(),
                kpp_locked=self.doors.kpp_locked,
            )
            dx, dz = nx - ws.x, nz - ws.z
            if math.hypot(dx, dz) > 0.01:
                ws.rot_y = math.atan2(dx, dz)
                ws.x, ws.z = nx, nz
                ws.moving = True
                wr.manual_move_ts = time.monotonic()
                ws.target_zone = _infer_zone(nx, nz)
                wr.path = []
                self._check_manual_theft_perimeter(wr)
                return True, "ok"
            # Blocked by door or boundary
            if is_inside_warehouse(ws.x, ws.z) and not self._wh_passable():
                ws.thought = "Ворота склада закрыты, не могу выйти!"
                return True, "blocked_warehouse"
            if self.doors.kpp_locked and x > 12.2:
                ws.thought = "КПП заблокирован! Проход закрыт!"
                return True, "blocked_kpp"
            return True, "clamped"
        else:
            # RTS ground click pathfinding
            gx = max(-18.0, min(18.6, x))
            gz = max(-13.2, min(13.4, z))
            path = find_path(
                (ws.x, ws.z),
                (gx, gz),
                warehouse_open=self._wh_passable(),
                kpp_locked=self.doors.kpp_locked,
            )
            if not path:
                ws.thought = "Проход закрыт — ворота заперты!"
                return True, "blocked_door"
            wr.path = path
            ws.target_zone = _infer_zone(gx, gz)
            ws.thought = "Иду в указанную точку…"
            return True, "ok"

    def _check_manual_theft_perimeter(self, wr: _WorkerRuntime) -> None:
        """
        Smart cargo movement monitor ('по работе' vs 'НЕ по работе'):
          - Carrying pallet toward KPP / outside (x >= 9.6) or into blind smoke_zone -> theft alert + photo to boss!
          - Carrying pallet to site_work (masonry) -> allowed work delivery (no spam).
        """
        ws = wr.state
        if not ws.carrying_pallet:
            return
        now = time.monotonic()
        leaving_kpp = ws.x >= 9.6 and ws.action != "UNLOAD_TRUCK"
        hiding_behind_bytovka = ws.z >= 10.2 and ws.x <= -4.5
        if (leaving_kpp or hiding_behind_bytovka) and (now - self._last_theft_alert_ts) > 5.0:
            self._last_theft_alert_ts = now
            self.theft_risk_kgs += 8000
            ws.action = "STEAL_PALLET"
            if hiding_behind_bytovka:
                ws.thought = "Прячу паллету за бытовкой… 🚨"
                zone, title, cam_lbl = "smoke_zone", "Вынос НЕ по работе (слепая зона)!", "CAM-04"
                summary = f"{ws.name} унёс паллету со склада в слепую зону за бытовку (риск 8 000 сом)."
            elif ws.x >= 12.4:
                ws.thought = "Несу паллету за КПП! 🚨"
                zone, title, cam_lbl = "gate_outside", "ТРЕВОГА: вынос паллеты за КПП!", "CAM-01 КПП"
                summary = f"{ws.name} выносит паллету газоблока за периметр КПП (убыток 8 000 сом)."
            else:
                ws.thought = "Несу паллету в сторону КПП… 🚨"
                zone, title, cam_lbl = "gate_kpp", "Вынос НЕ по работе (к КПП)!", "CAM-01 КПП"
                summary = f"{ws.name} уносит паллету со Склада №1 в сторону выезда (не на кладку!)."

            self._emit_alert(
                severity="critical",
                category="theft",
                zone=zone,
                x=ws.x,
                z=ws.z,
                title=title,
                ai_summary=summary,
                worker_id=ws.id,
                allow_duplicate=False,
            )
            self._add_log(cam_lbl, "Учет выноса CV", 14, f"🚨 {summary}")
            if self.sitetwin_enabled and ws.id != "azamat" and self.alerts:
                self.dispatch_foreman_to_alert(self.alerts[0].id, actor="SiteTwin AI")

    def manual_worker_action(self, wid: str, action: str, zone: Optional[str] = None) -> Dict[str, Any]:
        if wid not in self.workers:
            return {"ok": False, "message": "Рабочий не найден"}
        wr = self.workers[wid]
        ws = wr.state
        ws.manual_control = True

        if action == "toggle_helmet":
            ws.helmet = not ws.helmet
            if ws.helmet:
                ws.thought = "Надел каску — ТБ в норме 🪖"
                wr.violation_accum = 0.0
                self._add_log(ws.name, "Ручное действие", 1, "🪖 Надел строительную каску")
                return {"ok": True, "message": f"{ws.name} надел каску"}
            else:
                ws.thought = "Снял каску… проверим реакцию AI!"
                self._add_log(ws.name, "Ручное действие", 1, "⚠️ Снял каску (проверка детекции)")
                # Trigger prompt detection so live demo is snappy!
                cur_zone = _infer_zone(ws.x, ws.z)
                self._emit_alert(
                    severity="high",
                    category="helmet",
                    zone=cur_zone,
                    x=ws.x,
                    z=ws.z,
                    title="Нарушение ТБ: без каски",
                    ai_summary=f"{ws.name} снял каску в зоне «{cur_zone}» (зафиксировано камерой).",
                    worker_id=wid,
                    allow_duplicate=False,
                )
                if self.sitetwin_enabled and wid != "azamat":
                    az = self.workers["azamat"]
                    if not az.state.manual_control:
                        az.state.action = "SCOLD_WORKER"
                        az.state.target_worker_id = wid
                        az.state.thought = f"Камера заметила {ws.name}а без каски!"
                        self._route_worker_to_zone("azamat", cur_zone, exact_point=(ws.x, ws.z))
                return {"ok": True, "message": f"{ws.name} снял каску — алерт зафиксирован!"}

        if action == "pickup_pallet":
            if ws.carrying_pallet:
                return {"ok": True, "message": "Уже держит паллету в руках"}
            near_wh1 = is_inside_warehouse(ws.x, ws.z) or math.hypot(ws.x - (-11.5), ws.z - (-6.2)) < 6.0
            near_truck = math.hypot(ws.x - self.truck.x, ws.z - self.truck.z) < 5.5 and self.truck.cargo_pallets > 0
            if near_truck:
                self.truck.cargo_pallets -= 1
                ws.carrying_pallet = True
                ws.action = "UNLOAD_TRUCK"
                ws.thought = "Взял паллету с КамАЗа 📦"
                self._add_log(ws.name, "Ручное действие", 1, "📦 Взял паллету из кузова КамАЗа")
                return {"ok": True, "message": f"{ws.name} взял паллету с КамАЗа"}
            if near_wh1 or self.pallets_actual > 0:
                if not near_wh1:
                    # Smoothly allow demo pickup from warehouse if user hits button right away
                    if not self._wh_passable():
                        return {"ok": False, "message": "Ворота Склада №1 закрыты!"}
                    self._route_worker_to_zone(wid, "warehouse_1")
                    ws.thought = "Подойди ближе к складу №1 или возьми там"
                    return {"ok": False, "message": f"Подойди к Складу №1 — направил {ws.name}а туда"}
                if self.pallets_actual <= 0:
                    return {"ok": False, "message": "На Складе №1 нет паллет"}
                self.pallets_actual -= 1
                shortage = max(0, self.pallets_invoice - self.pallets_actual)
                self.theft_risk_kgs = max(0.0, shortage * 8000.0)
                ws.carrying_pallet = True
                ws.action = "WORK_SITE"
                ws.thought = "Взял паллету со Склада №1 📦"
                self._add_log(ws.name, "CAM-02 Склад", 12, f"📦 Взял паллету (остаток: {self.pallets_actual}/{self.pallets_invoice})")
                if self.is_night:
                    self._emit_alert(
                        severity="critical",
                        category="theft",
                        zone="warehouse_1",
                        x=ws.x,
                        z=ws.z,
                        title="Ночной забор со склада!",
                        ai_summary=f"CAM-02: {ws.name} взял паллету со Склада №1 в нерабочее время.",
                        worker_id=wid,
                        allow_duplicate=False,
                    )
                return {"ok": True, "message": f"{ws.name} взял паллету (склад: {self.pallets_actual}/{self.pallets_invoice})"}
            return {"ok": False, "message": "Нет паллет рядом"}

        if action == "drop_pallet":
            if not ws.carrying_pallet:
                return {"ok": False, "message": "В руках ничего нет"}
            ws.carrying_pallet = False
            in_wh1 = is_inside_warehouse(ws.x, ws.z) or math.hypot(ws.x - (-11.5), ws.z - (-6.2)) < 5.5
            if in_wh1:
                self.pallets_actual = min(20, self.pallets_actual + 1)
                shortage = max(0, self.pallets_invoice - self.pallets_actual)
                self.theft_risk_kgs = max(0.0, shortage * 8000.0)
                ws.action = "WORK_SITE"
                ws.thought = "Поставил паллету на Склад №1 ✅"
                self._add_log(ws.name, "CAM-02 Склад", 10, f"⬇ Положил паллету (склад: {self.pallets_actual}/{self.pallets_invoice})")
                return {"ok": True, "message": f"Паллета возвращена на склад ({self.pallets_actual}/{self.pallets_invoice})"}
            if ws.x >= 12.6:
                self.downtime_loss_kgs += 8000
                ws.thought = "Оставил паллету за периметром!"
                self._add_log(ws.name, "CAM-01 КПП", 12, "🚨 Паллета оставлена за КПП (−8 000 сом)")
                return {"ok": True, "message": "Паллета оставлена за КПП!"}
            self.saved_today_kgs += 1500
            ws.action = "WORK_SITE"
            is_work_zone = ws.x >= 1.2 and ws.z >= 1.2
            if is_work_zone:
                ws.thought = "Доставил паллету на кладку ✅"
                self._add_log(ws.name, "Учет выноса CV", 8, "✅ По работе: паллета доставлена в зону кладки (без тревоги)")
                return {"ok": True, "message": "✅ По работе: паллета доставлена на кладку"}
            ws.thought = "Отпустил паллету на площадке"
            self._add_log(ws.name, "Ручное действие", 1, "⬇ Выгрузил паллету на площадке")
            return {"ok": True, "message": "Паллета опущена на стройплощадке"}

        if action == "toggle_phone":
            if ws.action == "USE_PHONE":
                ws.action = "WORK_SITE"
                ws.thought = "Убрал телефон, работаю"
                return {"ok": True, "message": f"{ws.name} убрал телефон"}
            ws.action = "USE_PHONE"
            wr.path = []
            ws.thought = "Залип в смартфоне… 📱"
            cur_zone = _infer_zone(ws.x, ws.z)
            self._emit_alert(
                severity="medium",
                category="idle_phone",
                zone=cur_zone,
                x=ws.x,
                z=ws.z,
                title="Простой с телефоном",
                ai_summary=f"{ws.name} пользуется телефоном во время смены.",
                worker_id=wid,
                allow_duplicate=False,
            )
            return {"ok": True, "message": f"{ws.name} достал телефон"}

        if action == "smoke":
            ws.action = "SMOKE_BREAK"
            ws.thought = "Иду в курилку за бытовку"
            self._route_worker_to_zone(wid, "smoke_zone")
            return {"ok": True, "message": f"{ws.name} идет в курилку"}

        if action == "work":
            ws.action = "WORK_SITE"
            ws.thought = "Иду работать на кладку"
            self._route_worker_to_zone(wid, "site_work")
            return {"ok": True, "message": f"{ws.name} идет на кладку"}

        if action == "goto_zone" and zone:
            self._route_worker_to_zone(wid, zone)
            ws.thought = f"Иду в зону «{zone}»"
            return {"ok": True, "message": f"{ws.name} идет в {zone}"}

        return {"ok": False, "message": "Неизвестное действие"}

    # --- Boss Orders (whole brigade from the Chief) ---

    def apply_boss_order(self, order: str, actor: str = "Главный") -> str:
        if order == "toggle_kpp_lock":
            nxt = not self.doors.kpp_locked
            self.update_doors(kpp_locked=nxt, actor=actor)
            return "🔒 КПП заблокирован" if nxt else "🔓 КПП открыт"

        if order == "toggle_wh_door":
            nxt = not self.doors.warehouse_door_open
            self.update_doors(warehouse_door_open=nxt, warehouse_locked=not nxt, actor=actor)
            return "🚪 Ворота Склада №1 открыты" if nxt else "🔒 Ворота Склада №1 закрыты"

        if order == "gather_warehouse":
            self.doors.warehouse_door_open = True
            self.doors.warehouse_locked = False
            self.active_event = "📣 Приказ главного: общий сбор на Складе №1!"
            offsets = [(-1.4, -0.4), (0.0, -0.3), (1.4, -0.2), (-0.5, 1.0)]
            for (wid, wr), (ox, oz) in zip(self.workers.items(), offsets):
                if wr.state.manual_control:
                    continue
                wr.state.action = "WORK_SITE"
                wr.state.helmet = True
                wr.state.thought = "Срочный сбор у главного на складе!"
                self._route_worker_to_zone(wid, "warehouse_1", exact_point=(-11.5 + ox, -5.8 + oz))
                self._add_memory(wid, "Приказ: общий сбор на Складе №1")
            self._add_log("Главный", actor, 2, "📣 Вся бригада собрана внутри Склада №1 (CAM-02)")
            return "Вся бригада идет на Склад №1"

        if order == "check_helmets":
            self.active_event = "🪖 Приказ главного: немедленно проверить каски!"
            for wid, wr in self.workers.items():
                if wr.state.manual_control:
                    continue
                wr.state.helmet = True
                wr.state.stress = min(100, wr.state.stress + 12)
                wr.state.thought = "Каска надета, готов к проверке!"
                self._add_memory(wid, "Приказ: надеть каску")
            for a in self.alerts:
                if not a.resolved and a.category == "helmet":
                    a.resolved = True
                    a.resolved_by = actor
            self.saved_today_kgs += 4000
            self._add_log("Главный", actor, 2, "🪖 Приказ по СИЗ: вся бригада в касках")
            return "Все рабочие надели каски!"

        if order == "all_unload":
            self.doors.kpp_locked = False
            self.truck.barrier_open = True
            if self.truck.state == "blocked_gate":
                self.truck.state = "entering"
            self.domino_active = False
            self.active_event = "📦 Приказ главного: всем на разгрузку КамАЗа!"
            for wid, wr in self.workers.items():
                if wr.state.manual_control:
                    continue
                wr.state.helmet = True
                wr.state.action = "UNLOAD_TRUCK"
                wr.state.thought = "Иду разгружать КамАЗ на площадку!"
                self._route_worker_to_zone(wid, "unload_pad" if wid != "erlan" else "crane_base")
            self._add_log("Главный", actor, 2, "📦 Бригада направлена на разгрузку КамАЗа")
            return "Бригада пошла разгружать КамАЗ"

        if order == "bonus_all":
            self.active_event = "💰 Главный объявил премию +5 000 сом за смену без нарушений!"
            for wid, wr in self.workers.items():
                wr.state.discipline = min(98, wr.state.discipline + 20)
                wr.state.energy = min(100, wr.state.energy + 15)
                wr.state.stress = max(10, wr.state.stress - 15)
                if not wr.state.manual_control:
                    wr.state.helmet = True
                    wr.state.action = "WORK_SITE"
                    wr.state.thought = "Ура, премия! Работаем без нарушений!"
                    self._route_worker_to_zone(
                        wid, "crane_base" if wid == "erlan" else ("warehouse_1" if wid == "timur" else "site_work")
                    )
                self._add_memory(wid, "Обещана премия +5000 сом за ТБ")
            self.saved_today_kgs += 5500
            self._add_log("Главный", actor, 2, "💰 Объявлена премия — дисциплина бригады выросла!")
            return "Премия объявлена! Дисциплина бригады выросла."

        if order == "close_shift":
            self.set_night(True)
            self.update_doors(kpp_locked=True, warehouse_door_open=False, warehouse_locked=True, actor=actor)
            for wid, wr in self.workers.items():
                if wr.state.manual_control:
                    continue
                wr.state.action = "WORK_SITE"
                wr.state.thought = "Смена закрыта, иду в бытовку"
                self._route_worker_to_zone(wid, "bytovka")
            self.active_event = "🏁 Смена закрыта: прожекторы включены, КПП и склад заперты"
            return "Смена закрыта, объект под ночной охраной."

        return "Команда принята"

    def handle_boss_text_from_telegram(self, text: str, actor: str) -> str:
        """Route free-form Telegram text either to a specific named worker or the whole brigade."""
        low = text.lower()
        name_map = {
            "азамат": "azamat",
            "бакыт": "bakyt",
            "эрлан": "erlan",
            "тимур": "timur",
        }
        for ru_name, wid in name_map.items():
            if ru_name in low:
                self.command_worker(wid, text, source=actor)
                return f"Команда для {self.workers[wid].state.name}а: «{text}»"
        if any(k in low for k in ["закр", "блок", "запр"]) and any(k in low for k in ["кпп", "склад", "ворот"]):
            return self.lockdown_site(actor=actor)
        if any(k in low for k in ["откр"]) and any(k in low for k in ["кпп", "ворот", "склад"]):
            self.update_doors(kpp_locked=False, warehouse_door_open=True, warehouse_locked=False, actor=actor)
            return "КПП и ворота Склада №1 открыты!"
        if "каск" in low and ("всем" in low or "все" in low):
            return self.apply_boss_order("check_helmets", actor=actor)
        if "сбор" in low or ("всем" in low and "склад" in low):
            return self.apply_boss_order("gather_warehouse", actor=actor)
        self.trigger_god_event("custom", prompt=f"{actor}: {text}")
        return f"Общий приказ бригаде: «{text}»"

    # --- LLM Decisions (respect manual_control!) ---

    def apply_llm_decisions(self, result: BatchDecisionResult) -> None:
        self.edge.llm_provider = result.provider
        self.edge.latency_ms = result.latency_ms
        self.edge.llm_busy = False
        self.pending_direct_command = None

        for dec in result.decisions:
            if dec.id not in self.workers:
                continue
            wr = self.workers[dec.id]
            ws = wr.state
            # NEVER overwrite a worker currently controlled manually by the user!
            if ws.manual_control:
                continue

            prev_action = ws.action
            prev_helmet = ws.helmet

            ws.action = dec.action
            ws.helmet = dec.helmet
            ws.target_worker_id = dec.target_worker_id
            ws.thought = clamp_thought(dec.thought)

            if dec.action != "STEAL_PALLET":
                ws.carrying_pallet = False
                wr.steal_phase = 0

            if dec.action == "WORK_SITE":
                zone = "crane_base" if dec.id == "erlan" else ("warehouse_1" if dec.id == "timur" else "site_work")
                self._route_worker_to_zone(dec.id, zone)
            elif dec.action == "UNLOAD_TRUCK":
                if dec.id == "erlan":
                    # Crane operator MUST go to crane_base so crane starts & KPP opens automatically!
                    zone = "crane_base"
                elif dec.id == "azamat":
                    zone = "gate_kpp"
                else:
                    zone = "unload_pad" if self.truck.state == "unloading" else "gate_kpp"
                self._route_worker_to_zone(dec.id, zone)
            elif dec.action == "SMOKE_BREAK":
                self._route_worker_to_zone(dec.id, "smoke_zone")
            elif dec.action == "USE_PHONE":
                wr.path = []
            elif dec.action == "SCOLD_WORKER" and dec.target_worker_id in self.workers:
                tw = self.workers[dec.target_worker_id].state
                self._route_worker_to_zone(dec.id, tw.target_zone, exact_point=(tw.x + 0.9, tw.z + 0.4))
            elif dec.action == "STEAL_PALLET":
                wr.steal_phase = 0
                ws.carrying_pallet = False
                self._route_worker_to_zone(dec.id, "warehouse_1")

            if prev_action != dec.action or prev_helmet != dec.helmet:
                helmet_tag = "" if dec.helmet else " (без каски)"
                self._add_log(ws.name, result.provider, result.latency_ms, f"{dec.reason} → {dec.action}{helmet_tag}")
                self._add_memory(dec.id, f"Решил: {dec.action}{helmet_tag}")
            elif dec.id in {"azamat", "bakyt"}:
                self._add_log(ws.name, result.provider, result.latency_ms, f"«{ws.thought}» ({dec.action})")

    def get_llm_context(self) -> Dict[str, Any]:
        return {
            "time": _fmt_shift_time(self.shift_minutes),
            "sitetwin_enabled": self.sitetwin_enabled,
            "is_night": self.is_night,
            "weather": self.weather,
            "inspection_active": self.inspection_active,
            "truck_state": self.truck.state,
            "pallets_actual": self.pallets_actual,
            "active_event": self.active_event,
            "direct_command": self.pending_direct_command,
            "unresolved_alerts": [
                {"id": a.id, "title": a.title, "worker": a.worker_id, "zone": a.zone}
                for a in self.alerts
                if not a.resolved
            ],
            "workers": [wr.state.model_dump() for wr in self.workers.values()],
        }

    # --- External Control Methods ---

    def set_sitetwin(self, enabled: bool) -> None:
        self.sitetwin_enabled = enabled
        if enabled:
            self.active_event = "SiteTwin AI ВКЛЮЧЕН — контроль камер и Telegram активны"
            self._add_log("Система", "Command Center", 1, "🟢 SiteTwin AI ВКЛЮЧЕН: алерты и автоконтроль активны")
            self._add_memory("azamat", "Получил сводку нарушений от SiteTwin AI")
        else:
            self.active_event = "SiteTwin AI ОТКЛЮЧЕН — слепой режим (пуши в Telegram молчат)"
            self._add_log("Система", "Command Center", 1, "🔴 SiteTwin AI ВЫКЛЮЧЕН: бригада без контроля")

    def set_night(self, is_night: bool) -> None:
        self.is_night = is_night
        if is_night:
            if self.shift_minutes < 13 * 60:
                self.shift_minutes = 13 * 60 + 45
            self.crane.status = "night_standby"
            self.active_event = "Ночной режим — прожекторы и свет в складе включены"
        else:
            if self.shift_minutes >= 12 * 60:
                self.shift_minutes = 38.0
            self.active_event = "Дневная смена — штатное освещение"

    def set_weather(self, weather: WeatherType) -> None:
        self.weather = weather
        if weather == "rain":
            self.crane.status = "paused_weather"
            self.active_event = "Сильный ливень — крановые работы приостановлены"
            self._add_log("Погода", "Метеодатчик", 8, "🌧 Ливень: мокрый асфальт, пауза крана")
        else:
            self.active_event = "Погода ясная — возобновление работ"

    def trigger_god_event(self, event_type: str, prompt: Optional[str] = None) -> None:
        if event_type == "rain":
            self.set_weather("rain")
        elif event_type == "clear_weather":
            self.set_weather("clear")
        elif event_type == "inspection":
            self.inspection_active = True
            self.inspection_timer = 35.0
            self.active_event = "🚨 ВНЕПЛАНОВАЯ ПРОВЕРКА ГОСЭКОТЕХИНСПЕКЦИИ!"
            self._add_log("Сценарий", "От главного", 2, "🚨 Приехала проверка по ТБ!")
            for wid in self.workers:
                self._add_memory(wid, "Срочно! Проверка по ТБ на КПП!")
                self.workers[wid].state.stress = min(100, self.workers[wid].state.stress + 30)
        elif event_type == "block_gate":
            self.domino_active = True
            self.truck.x = 14.0
            self.truck.state = "blocked_gate"
            self.truck.barrier_open = False
            self.crane.status = "idle_late_operator"
            self.active_event = "🚧 Проезд КПП заблокирован — КамАЗ простаивает"
            self._emit_alert(
                severity="high", category="gate", zone="gate_kpp", x=14.0, z=-6.0,
                title="Затор КамАЗа на КПП",
                ai_summary="Въезд заблокирован, КамАЗ ждет разгрузку.",
                worker_id="erlan",
            )
        elif event_type == "delivery_truck":
            self.set_night(False)
            self.doors.kpp_locked = False
            self.doors.warehouse_door_open = True
            self.doors.warehouse_locked = False
            self.truck.cargo_pallets = 4
            self.truck.x = 19.0
            self.truck.state = "entering"
            self.truck.barrier_open = True
            self.domino_active = False
            self.active_event = "🚚 Приехала поставка (+4 паллеты газоблока)!"
            self._add_log("Сценарий", "От главного", 2, "🚚 Новая поставка КамАЗа — шлагбаум открыт")
        elif event_type == "chaos_mode":
            self.set_sitetwin(False)
            for wid in ("bakyt", "timur", "erlan"):
                wr = self.workers[wid]
                if wr.state.manual_control:
                    continue
                wr.state.helmet = False
                wr.state.action = "SMOKE_BREAK" if wid != "timur" else "USE_PHONE"
                wr.state.thought = "Контроль выключен, можно отдохнуть!"
                if wid != "timur":
                    self._route_worker_to_zone(wid, "smoke_zone")
        elif event_type == "night_theft":
            self.set_night(True)
            self.doors.warehouse_door_open = True
            self.doors.warehouse_locked = False
            self.active_event = "🌙 Ночной сценарий: кража паллеты со Склада №1!"
            tw = self.workers["timur"]
            tw.state.manual_control = False
            tw.state.action = "STEAL_PALLET"
            tw.state.helmet = False
            tw.state.stress = 42
            tw.steal_phase = 0
            tw.state.carrying_pallet = False
            tw.state.thought = "В складе темно, вынесу паллету через КПП"
            self._route_worker_to_zone("timur", "warehouse_1")
            self._add_memory("timur", "Зашел в Склад №1 после смены")
            self._add_log("Сценарий", "CAM-02 Склад", 2, "🌙 Подозрительная активность внутри Склада №1")
        elif event_type in {"domino_demo", "reset_shift"}:
            self.reset_shift()
        elif event_type == "custom" and prompt:
            clean = prompt.strip()
            self.active_event = f"⚡ Приказ главного: {clean}"
            self._add_log("Главный", "Custom Prompt", 2, f"⚡ «{clean}»")
            for wid in self.workers:
                self._add_memory(wid, f"Приказ: {clamp_thought(clean, 7, 48)}")

    def command_worker(self, worker_id: str, message: str, source: str = "Главный") -> bool:
        if worker_id not in self.workers:
            return False
        clean = message.strip()
        wr = self.workers[worker_id]
        wr.state.manual_control = False  # Let LLM execute verbal command
        self.pending_direct_command = {"worker_id": worker_id, "message": clean}
        self._add_memory(worker_id, f"{source}: «{clamp_thought(clean, 8, 52)}»")
        wr.state.thought = "Слушаю приказ главного…"
        self._add_log(wr.state.name, source, 1, f"🎤 «{clean}»")
        return True

    def apply_room_scan(self, room_name: str, objects: list[dict[str, Any]]) -> str:
        """Apply user-verified AI Room Scanner objects directly to the live 3D twin & invoice."""
        active = [o for o in objects if o.get("role") != "ignore"]
        pallets = [o for o in active if o.get("role") == "pallet"]
        rebars = [o for o in active if o.get("role") == "rebar"]
        extras = [o for o in active if o.get("role") in {"tools", "warehouse", "work_zone", "kpp_door", "danger_zone"}]

        self.custom_room_name = room_name
        if len(pallets) > 0:
            self.pallets_invoice = min(20, len(pallets))
            self.pallets_actual = min(20, len(pallets))
            self.theft_risk_kgs = 0.0
        if len(rebars) > 0:
            self.rebar_invoice = min(8, len(rebars))
            self.rebar_actual = min(8, len(rebars))

        self.custom_objects = [
            CustomTwinObject(
                id=str(o.get("id", f"C-{i}")),
                label=str(o.get("label", "Объект"))[:36],
                role=str(o.get("role", "tools")),
                world_x=round(float(o.get("world_x", 0.0)), 2),
                world_z=round(float(o.get("world_z", 0.0)), 2),
                unit_price_kgs=int(o.get("unit_price_kgs", 0)),
                track_theft=bool(o.get("track_theft", False)),
            )
            for i, o in enumerate(extras[:16])
        ]
        summary = f"Скан «{room_name}»: паллет {len(pallets)}, арматуры {len(rebars)}, доп. объектов {len(self.custom_objects)}"
        self.active_event = f"📷 {summary}"
        self._add_log("AI Сканер", "Room Twin", 15, f"✅ {summary}")
        return summary

    def clear_room_scan(self) -> None:
        self.custom_room_name = None
        self.custom_objects = []
        self.pallets_actual = 17
        self.pallets_invoice = 20
        self.rebar_actual = 8
        self.rebar_invoice = 8
        self.theft_risk_kgs = 24000.0
        self._add_log("AI Сканер", "Room Twin", 5, "↻ Восстановлен стандартный объект ЖК «Ала-Тоо»")

    def record_ws_bytes(self, num_bytes: int) -> None:
        now = time.monotonic()
        self._last_packet_sizes.append((now, num_bytes))
        cutoff = now - 3.0
        while self._last_packet_sizes and self._last_packet_sizes[0][0] < cutoff:
            self._last_packet_sizes.popleft()
        if len(self._last_packet_sizes) >= 2:
            span = max(0.5, self._last_packet_sizes[-1][0] - self._last_packet_sizes[0][0])
            total_bytes = sum(b for _, b in self._last_packet_sizes)
            self.edge.bandwidth_kbps = round((total_bytes / 1024.0) / span, 2)

    # --- 10 Hz Physics / Closed-Loop Step ---

    def step(self, dt: float) -> None:
        self.tick_count += 1
        if self.mode != "simulation":
            return

        self.shift_minutes += dt / 8.0
        now_mono = time.monotonic()

        if self.inspection_active:
            self.inspection_timer -= dt
            if self.inspection_timer <= 0:
                self.inspection_active = False
                self.active_event = (
                    "Проверка завершена — замечаний нет"
                    if self.sitetwin_enabled
                    else "Проверка выписала штраф по ТБ!"
                )

        wh_open = self._wh_passable()

        for wid, wr in self.workers.items():
            ws = wr.state
            wr.scold_cooldown = max(0.0, wr.scold_cooldown - dt)

            # Live pursuit for Azamat when scolding
            if (
                wid == "azamat"
                and not ws.manual_control
                and ws.action == "SCOLD_WORKER"
                and ws.target_worker_id in self.workers
            ):
                target = self.workers[ws.target_worker_id].state
                d_to_target = math.hypot(target.x - ws.x, target.z - ws.z)
                if d_to_target > 2.4 and (
                    not wr.path
                    or math.hypot(wr.path[-1][0] - target.x, wr.path[-1][1] - target.z) > 2.5
                ):
                    wr.path = find_path(
                        (ws.x, ws.z), (target.x, target.z),
                        warehouse_open=wh_open, kpp_locked=self.doors.kpp_locked,
                    )

            if wr.path:
                tx, tz = wr.path[0]
                dx, dz = tx - ws.x, tz - ws.z
                dist = math.hypot(dx, dz)
                step_dist = wr.speed * dt
                nx = tx if dist <= step_dist + 0.05 else ws.x + (dx / dist) * step_dist
                nz = tz if dist <= step_dist + 0.05 else ws.z + (dz / dist) * step_dist

                # Re-check locked warehouse door mid-walk
                if not wh_open and (is_inside_warehouse(ws.x, ws.z) != is_inside_warehouse(nx, nz)):
                    wr.path = []
                    ws.moving = False
                    ws.thought = "Ворота склада заперты! 🔒"
                elif self.doors.kpp_locked and ws.x <= 12.2 and nx > 12.2:
                    wr.path = []
                    ws.moving = False
                    ws.thought = "КПП заблокирован! 🔒"
                else:
                    if dist <= step_dist + 0.05:
                        ws.x, ws.z = tx, tz
                        wr.path.pop(0)
                        ws.moving = len(wr.path) > 0
                    else:
                        ws.x, ws.z = nx, nz
                        ws.rot_y = math.atan2(dx, dz)
                        ws.moving = True
                    ws.target_zone = _infer_zone(ws.x, ws.z)
                    if ws.manual_control:
                        self._check_manual_theft_perimeter(wr)
            else:
                if ws.manual_control and (now_mono - wr.manual_move_ts) < 0.25:
                    ws.moving = True
                else:
                    ws.moving = False

            # Energy & stress dynamics
            if ws.action in {"WORK_SITE", "UNLOAD_TRUCK"}:
                ws.energy = max(12, int(ws.energy - (1 if self.tick_count % 32 == 0 else 0)))
                ws.stress = max(10, int(ws.stress - (1 if self.tick_count % 45 == 0 else 0)))
            elif ws.action in {"SMOKE_BREAK", "USE_PHONE"}:
                ws.energy = min(98, int(ws.energy + (1 if self.tick_count % 22 == 0 else 0)))

            # Autonomous AI Theft two-stage machine (Timur)
            if not ws.manual_control and ws.action == "STEAL_PALLET":
                if wr.steal_phase == 0 and not wr.path and is_inside_warehouse(ws.x, ws.z):
                    wr.steal_phase = 1
                    ws.carrying_pallet = True
                    if self.pallets_actual > 6:
                        self.pallets_actual -= 1
                    ws.thought = "Взял газоблок со склада, несу к КПП…"
                    self._route_worker_to_zone(wid, "gate_outside")
                    if now_mono - self._last_theft_alert_ts > 8.0:
                        self._last_theft_alert_ts = now_mono
                        self.theft_risk_kgs += 8000
                        alert = self._emit_alert(
                            severity="critical", category="theft",
                            zone="warehouse_1", x=ws.x, z=ws.z,
                            title="ТРЕВОГА: хищение паллеты!",
                            ai_summary=f"CAM-02: {ws.name} выносит паллету со Склада №1 к КПП (+8 000 сом).",
                            worker_id=wid,
                        )
                        if self.sitetwin_enabled:
                            self.dispatch_foreman_to_alert(alert.id, actor="SiteTwin AI")
                elif wr.steal_phase == 1 and ws.x >= 16.0:
                    if not self.sitetwin_enabled:
                        self.downtime_loss_kgs += 8000
                        ws.carrying_pallet = False
                        wr.steal_phase = 0
                        self._add_log("CAM-01 КПП", "Периметр", 18, "🚨 Паллета вынесена за периметр (−8 000 сом)!")
                        self._route_worker_to_zone(wid, "warehouse_1")
                        ws.action = "SMOKE_BREAK"

            # Helmet / idle alert tracking
            is_violating = (
                (not ws.helmet)
                or (ws.action == "USE_PHONE")
                or (ws.action == "SMOKE_BREAK" and not (self.weather == "rain" and ws.helmet))
            )
            if wid != "azamat" and is_violating and ws.action != "STEAL_PALLET":
                wr.violation_accum += dt
                if wr.violation_accum > 4.5 and (now_mono - wr.last_alert_ts) > 22.0:
                    wr.last_alert_ts = now_mono
                    cur_zone = _infer_zone(ws.x, ws.z)
                    if not ws.helmet:
                        title = "Без каски + курилка" if ws.action == "SMOKE_BREAK" else "Нарушение ТБ: без каски"
                        sev: SeverityType = "high"
                        cat: AlertCategoryType = "helmet"
                        summary = f"{ws.name} без каски ({camera_for_zone(cur_zone, ws.x, ws.z).upper()})."
                    else:
                        title = "Простой с телефоном" if ws.action == "USE_PHONE" else "Уход в курилку"
                        sev = "medium"
                        cat = "idle_phone"
                        summary = f"{ws.name} отвлекся от работы ({ws.action})."
                    self._emit_alert(
                        severity=sev, category=cat, zone=cur_zone, x=ws.x, z=ws.z,
                        title=title, ai_summary=summary, worker_id=wid,
                    )
            else:
                wr.violation_accum = max(0.0, wr.violation_accum - dt * 1.5)

        # Closed-loop proximity reflex: Azamat intercepts violator (< 3.0m)
        az = self.workers["azamat"]
        if (
            self.sitetwin_enabled
            and not az.state.manual_control
            and az.state.action == "SCOLD_WORKER"
            and az.state.target_worker_id in self.workers
        ):
            tid = az.state.target_worker_id
            tw = self.workers[tid]
            dist = math.hypot(az.state.x - tw.state.x, az.state.z - tw.state.z)
            if dist < 3.0 and tw.scold_cooldown <= 0:
                tw.scold_cooldown = 14.0
                was_stealing = tw.state.action == "STEAL_PALLET" or tw.state.carrying_pallet
                if was_stealing and tw.state.carrying_pallet:
                    self.pallets_actual = min(self.pallets_invoice, self.pallets_actual + 1)
                    self.theft_risk_kgs = max(0.0, self.theft_risk_kgs - 8000.0)
                    self.saved_today_kgs += 8000.0
                    tw.state.thought = "Пойман Азаматом! Возвращаю паллету!"
                    self._add_memory(tid, "Перехвачен Азаматом при выносе")
                    self._add_log("Азамат", "Перехват <3м", 3, f"🛡 {tw.state.name} перехвачен, паллета возвращена!")
                else:
                    self.saved_today_kgs += 2500.0
                    tw.state.thought = "Понял, Азамат! Надеваю каску!"
                    self._add_memory(tid, "Получил выговор от Азамата")
                    self._add_log("Азамат", "Рефлекс <3м", 3, f"⚡ Выговор {tw.state.name}у → каска надета")

                tw.state.helmet = True
                tw.state.carrying_pallet = False
                tw.steal_phase = 0
                tw.state.stress = min(100, tw.state.stress + 30)
                tw.state.discipline = min(92, tw.state.discipline + 8)
                if not tw.state.manual_control:
                    tw.state.action = "WORK_SITE"
                    self._route_worker_to_zone(tid, "warehouse_1" if tid == "timur" else "site_work")

                for a in self.alerts:
                    if not a.resolved and a.worker_id == tid and a.category in {"helmet", "idle_phone", "theft"}:
                        a.resolved = True
                        a.resolved_by = "Азамат (ИИ-бригадир)"

                az.state.action = "WORK_SITE"
                az.state.target_worker_id = None
                az.state.thought = f"Порядок наведен ({tw.state.name})"
                self._route_worker_to_zone("azamat", "patrol_center")

        # Crane & KamAZ Truck Domino logic
        erlan = self.workers["erlan"].state
        erlan_at_crane = math.hypot(erlan.x - 0.4, erlan.z - 1.9) < 3.6 and erlan.action in {"WORK_SITE", "UNLOAD_TRUCK"}

        if self.is_night:
            self.crane.status = "night_standby"
        elif self.weather == "rain":
            self.crane.status = "paused_weather"
        elif erlan_at_crane and self.sitetwin_enabled:
            self.crane.status = "active"
            self.crane.angle_rad = (self.crane.angle_rad + dt * 0.28) % math.tau
            self.crane.trolley_pos = 0.52 + 0.32 * math.sin(self.tick_count * 0.03)
            self.crane.hook_depth = 0.35 + 0.18 * math.cos(self.tick_count * 0.04)
            if self.domino_active and self.tick_count > 65 and not self.doors.kpp_locked:
                self.domino_active = False
                self.truck.barrier_open = True
                if self.truck.state == "blocked_gate":
                    self.truck.state = "entering"
                for a in self.alerts:
                    if not a.resolved and a.category == "gate":
                        a.resolved = True
                        a.resolved_by = "Эрлан запустил кран"
                self.saved_today_kgs += 4500
        elif not self.sitetwin_enabled and erlan.action in {"SMOKE_BREAK", "USE_PHONE"}:
            self.crane.status = "idle_late_operator"
            self.domino_active = True

        # Truck motion (honors locked KPP barrier!)
        if self.doors.kpp_locked:
            self.truck.barrier_open = False
        elif self.truck.state == "entering":
            self.truck.barrier_open = True
            self.truck.x = max(5.6, self.truck.x - dt * 2.2)
            if self.truck.x <= 5.65:
                self.truck.state = "unloading"
                self._unload_accum = 0.0
        elif self.truck.state == "unloading":
            self.truck.barrier_open = False
            timur_helping = self.workers["timur"].state.action == "UNLOAD_TRUCK"
            if self.sitetwin_enabled or timur_helping:
                self._unload_accum += dt
                if self._unload_accum >= 7.5 and self.truck.cargo_pallets > 0:
                    self._unload_accum = 0.0
                    self.truck.cargo_pallets -= 1
                    self.pallets_actual = min(20, self.pallets_actual + 1)
                    shortage = max(0, self.pallets_invoice - self.pallets_actual)
                    self.theft_risk_kgs = max(0.0, shortage * 8000.0)
                    self.saved_today_kgs += 2000
                    self._add_log("CAM-02 Склад", "Учет", 20, f"📦 Разгружена паллета ({self.pallets_actual}/{self.pallets_invoice})")
                    if self.truck.cargo_pallets == 0:
                        self.truck.state = "departed"
                        self.truck.barrier_open = True
        elif self.truck.state == "departed":
            self.truck.x = min(22.0, self.truck.x + dt * 2.6)
            if self.truck.x >= 21.8:
                self.truck.barrier_open = False
                self.truck.cargo_pallets = 3
                self.truck.state = "approaching"
        elif self.truck.state == "approaching":
            self.truck.x = max(14.0, self.truck.x - dt * 1.4)
            if self.truck.x <= 14.05:
                self.truck.state = "entering" if (self.crane.status == "active" and self.sitetwin_enabled) else "blocked_gate"

        # Simplified smooth Finance & Efficiency
        idle_workers = sum(
            1 for wid, wr in self.workers.items()
            if wid != "azamat" and wr.state.action in {"SMOKE_BREAK", "USE_PHONE", "STEAL_PALLET"}
        )
        no_helmet = sum(1 for wr in self.workers.values() if not wr.state.helmet)

        loss_rate = 0.0
        if self.truck.state == "blocked_gate":
            loss_rate += 110.0 if self.sitetwin_enabled else 320.0
        loss_rate += idle_workers * (65.0 if self.sitetwin_enabled else 190.0)
        loss_rate += no_helmet * (35.0 if self.sitetwin_enabled else 130.0)
        self.downtime_loss_kgs += loss_rate * dt

        if self.sitetwin_enabled and idle_workers <= 1:
            self.saved_today_kgs += (115.0 if self.crane.status == "active" else 45.0) * dt

        target_eff = 92.0 - idle_workers * 16.0 - no_helmet * 8.0 - (12.0 if self.truck.state == "blocked_gate" else 0.0)
        if not self.sitetwin_enabled:
            target_eff -= 12.0
        target_eff = max(18.0, min(97.0, target_eff))
        self.shift_efficiency_pct += (target_eff - self.shift_efficiency_pct) * min(1.0, dt * 0.45)

        def lerp(a: float, b: float, k: float) -> float:
            return round(max(0.08, min(1.0, a + (b - a) * k)), 2)

        in_smoke = sum(1 for wr in self.workers.values() if wr.state.target_zone == "smoke_zone")
        in_work = sum(1 for wr in self.workers.values() if wr.state.action == "WORK_SITE")
        in_wh1 = sum(1 for wr in self.workers.values() if is_inside_warehouse(wr.state.x, wr.state.z))
        kpp_heat = 0.85 if self.truck.state == "blocked_gate" else 0.46
        self.heatmap = HeatmapState(
            site_work=lerp(self.heatmap.site_work, min(1.0, 0.25 + in_work * 0.24), dt * 0.25),
            warehouse_1=lerp(self.heatmap.warehouse_1, min(1.0, 0.28 + in_wh1 * 0.28), dt * 0.25),
            gate_kpp=lerp(self.heatmap.gate_kpp, kpp_heat, dt * 0.25),
            smoke_zone=lerp(self.heatmap.smoke_zone, min(1.0, 0.18 + in_smoke * 0.42 + (0.25 if not self.sitetwin_enabled else 0.0)), dt * 0.2),
        )

        self._replay_accum += dt
        if self._replay_accum >= 1.2:
            self._replay_accum = 0.0
            self.replay_buffer.append(self.build_snapshot().model_dump())

    def build_snapshot(self) -> WorldSnapshot:
        return WorldSnapshot(
            tick=self.tick_count,
            mode=self.mode,
            sitetwin_enabled=self.sitetwin_enabled,
            llm_engine=self.llm_engine,
            time=_fmt_shift_time(self.shift_minutes),
            shift_minutes=round(self.shift_minutes, 1),
            is_night=self.is_night,
            weather=self.weather,
            active_event=self.active_event,
            domino_active=self.domino_active,
            inspection_active=self.inspection_active,
            doors=self.doors.model_copy(),
            tg_rules=self.tg_rules.model_copy(),
            custom_room_name=self.custom_room_name,
            custom_objects=[o.model_copy() for o in self.custom_objects],
            edge=self.edge.model_copy(),
            inventory=InventoryState(
                pallets=InventoryItem(actual=self.pallets_actual, invoice=self.pallets_invoice),
                rebar_bundles=InventoryItem(actual=self.rebar_actual, invoice=self.rebar_invoice),
            ),
            attendance=self._build_attendance(),
            finance=FinanceState(
                downtime_loss_kgs=int(self.downtime_loss_kgs),
                theft_risk_kgs=int(self.theft_risk_kgs),
                saved_today_kgs=int(self.saved_today_kgs),
                shift_efficiency_pct=int(round(self.shift_efficiency_pct)),
            ),
            crane=CraneState(
                angle_rad=round(self.crane.angle_rad, 3),
                trolley_pos=round(self.crane.trolley_pos, 3),
                hook_depth=round(self.crane.hook_depth, 3),
                status=self.crane.status,
            ),
            truck=TruckState(
                x=round(self.truck.x, 2),
                z=round(self.truck.z, 2),
                rot_y=round(self.truck.rot_y, 3),
                state=self.truck.state,
                barrier_open=self.truck.barrier_open,
                cargo_pallets=self.truck.cargo_pallets,
            ),
            workers=[
                wr.state.model_copy(
                    deep=True,
                    update={
                        "x": round(wr.state.x, 2),
                        "z": round(wr.state.z, 2),
                        "rot_y": round(wr.state.rot_y, 2),
                    },
                )
                for wr in self.workers.values()
            ],
            alerts=[a.model_copy() for a in self.alerts[:10]],
            agent_logs=[l.model_copy() for l in self.agent_logs[:12]],
            heatmap=self.heatmap.model_copy(),
        )
