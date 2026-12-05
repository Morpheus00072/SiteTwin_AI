from __future__ import annotations

from typing import Literal, Optional
from pydantic import BaseModel, Field


ModeType = Literal["simulation", "cv"]
LlmEngineType = Literal["auto", "local", "cloud", "rules"]
WeatherType = Literal["clear", "rain"]
ActionType = Literal[
    "WORK_SITE",
    "UNLOAD_TRUCK",
    "SMOKE_BREAK",
    "USE_PHONE",
    "SCOLD_WORKER",
    "STEAL_PALLET",
]
SeverityType = Literal["low", "medium", "high", "critical"]
AlertCategoryType = Literal["theft", "helmet", "idle_phone", "gate", "inventory", "other"]
CameraIdType = Literal["cam1", "cam2", "cam3", "cam4"]
CraneStatusType = Literal["active", "idle_late_operator", "idle_no_materials", "paused_weather", "night_standby"]
TruckStateType = Literal["blocked_gate", "entering", "unloading", "departed", "approaching"]


class EdgeStatus(BaseModel):
    online: bool = True
    llm_provider: str = "Rules Engine (Local)"
    latency_ms: int = 12
    bandwidth_kbps: float = 2.6
    rtsp_baseline_kbps: float = 4200.0
    telegram_connected: bool = False
    llm_busy: bool = False


class SiteDoorsState(BaseModel):
    kpp_locked: bool = False
    warehouse_door_open: bool = True
    warehouse_locked: bool = False


class TelegramRules(BaseModel):
    helmets: bool = True
    theft: bool = True
    idle_phone: bool = False
    cv_events: bool = True


class InventoryItem(BaseModel):
    actual: int
    invoice: int


class InventoryState(BaseModel):
    pallets: InventoryItem
    rebar_bundles: InventoryItem


class AttendanceRecord(BaseModel):
    id: str
    name: str
    role: str
    plan: str
    actual: str
    late_min: int
    present: bool = True


class AttendanceState(BaseModel):
    payroll_count: int = 5
    camera_count: int = 4
    ghost_workers: list[str] = Field(default_factory=lambda: ["Нурлан (не прошел КПП)"])
    records: list[AttendanceRecord]


class FinanceState(BaseModel):
    downtime_loss_kgs: int
    theft_risk_kgs: int
    saved_today_kgs: int
    shift_efficiency_pct: int


class CraneState(BaseModel):
    angle_rad: float
    trolley_pos: float
    hook_depth: float = 0.35
    status: CraneStatusType


class TruckState(BaseModel):
    x: float
    z: float
    rot_y: float = 0.0
    state: TruckStateType
    barrier_open: bool
    cargo_pallets: int = 4


class WorkerState(BaseModel):
    id: str
    name: str
    role: str
    x: float
    z: float
    rot_y: float = 0.0
    moving: bool = False
    carrying_pallet: bool = False
    manual_control: bool = False
    target_zone: str
    action: ActionType
    target_worker_id: Optional[str] = None
    helmet: bool
    energy: int = Field(ge=0, le=100)
    discipline: int = Field(ge=0, le=100)
    stress: int = Field(ge=0, le=100)
    late_min: int = 0
    schedule: str = "08:00–17:00"
    thought: str
    memory: list[str] = Field(default_factory=list)


class AlertItem(BaseModel):
    id: str
    time: str
    severity: SeverityType
    category: AlertCategoryType = "other"
    camera_id: CameraIdType = "cam1"
    zone: str
    x: float
    z: float
    title: str
    ai_summary: str
    worker_id: Optional[str] = None
    resolved: bool = False
    resolved_by: Optional[str] = None
    telegram_sent: bool = False


class AgentLogItem(BaseModel):
    id: str
    time: str
    worker: str
    provider: str
    latency_ms: int
    text: str


class HeatmapState(BaseModel):
    site_work: float = Field(ge=0.0, le=1.0)
    warehouse_1: float = Field(ge=0.0, le=1.0)
    gate_kpp: float = Field(ge=0.0, le=1.0)
    smoke_zone: float = Field(ge=0.0, le=1.0)


class CustomTwinObject(BaseModel):
    id: str
    label: str
    role: str
    world_x: float
    world_z: float
    unit_price_kgs: int = 0
    track_theft: bool = False


class WorldSnapshot(BaseModel):
    tick: int = 0
    mode: ModeType = "simulation"
    sitetwin_enabled: bool = True
    llm_engine: LlmEngineType = "auto"
    time: str = "08:35"
    shift_minutes: float = 35.0
    is_night: bool = False
    weather: WeatherType = "clear"
    active_event: Optional[str] = None
    domino_active: bool = True
    inspection_active: bool = False
    doors: SiteDoorsState = Field(default_factory=SiteDoorsState)
    tg_rules: TelegramRules = Field(default_factory=TelegramRules)
    custom_room_name: Optional[str] = None
    custom_objects: list[CustomTwinObject] = Field(default_factory=list)
    edge: EdgeStatus
    inventory: InventoryState
    attendance: AttendanceState
    finance: FinanceState
    crane: CraneState
    truck: TruckState
    workers: list[WorkerState]
    alerts: list[AlertItem]
    agent_logs: list[AgentLogItem]
    heatmap: HeatmapState


# --- REST Request Payloads ---

class ToggleSiteTwinRequest(BaseModel):
    enabled: bool


class SetModeRequest(BaseModel):
    mode: ModeType


class SetLlmEngineRequest(BaseModel):
    engine: LlmEngineType


class SetNightRequest(BaseModel):
    is_night: bool


class SetWeatherRequest(BaseModel):
    weather: WeatherType


class GodEventRequest(BaseModel):
    event_type: Literal[
        "rain",
        "clear_weather",
        "inspection",
        "block_gate",
        "delivery_truck",
        "night_theft",
        "chaos_mode",
        "domino_demo",
        "reset_shift",
        "custom",
    ]
    prompt: Optional[str] = None


class BossOrderRequest(BaseModel):
    order: Literal[
        "gather_warehouse",
        "check_helmets",
        "all_unload",
        "bonus_all",
        "close_shift",
        "toggle_kpp_lock",
        "toggle_wh_door",
    ]


class DoorsUpdateRequest(BaseModel):
    kpp_locked: Optional[bool] = None
    warehouse_door_open: Optional[bool] = None
    warehouse_locked: Optional[bool] = None


class WorkerCommandRequest(BaseModel):
    message: str = Field(min_length=1, max_length=280)


class WorkerManualToggleRequest(BaseModel):
    enabled: bool


class WorkerMoveRequest(BaseModel):
    x: float
    z: float
    direct: bool = False


class WorkerManualActionRequest(BaseModel):
    action: Literal[
        "toggle_helmet",
        "pickup_pallet",
        "drop_pallet",
        "toggle_phone",
        "smoke",
        "work",
        "goto_zone",
    ]
    zone: Optional[str] = None


class ResolveAlertRequest(BaseModel):
    resolved_by: str = "Web Dashboard"


class AlertScreenshotRequest(BaseModel):
    image_base64: str


class CvTriggerAlertRequest(BaseModel):
    id: str
    title: str
    severity: SeverityType = "high"
    category: AlertCategoryType = "other"
    zone: str = "gate_kpp"
    x: float = 12.0
    z: float = -6.0
    ai_summary: str
    image_base64: Optional[str] = None


class ReportRequest(BaseModel):
    send_telegram: bool = False


class ShiftReportResponse(BaseModel):
    id: str
    generated_at: str
    provider: str
    latency_ms: int
    summary_markdown: str
    kpi: dict
    telegram_sent: bool = False
