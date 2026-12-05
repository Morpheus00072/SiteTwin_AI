export type ModeType = 'simulation' | 'cv';
export type LlmEngineType = 'auto' | 'local' | 'cloud' | 'rules';
export type WeatherType = 'clear' | 'rain';
export type ActionType =
  | 'WORK_SITE'
  | 'UNLOAD_TRUCK'
  | 'SMOKE_BREAK'
  | 'USE_PHONE'
  | 'SCOLD_WORKER'
  | 'STEAL_PALLET';
export type SeverityType = 'low' | 'medium' | 'high' | 'critical';
export type AlertCategoryType = 'theft' | 'helmet' | 'idle_phone' | 'gate' | 'inventory' | 'other';
export type CameraId = 'cam1' | 'cam2' | 'cam3' | 'cam4';
export type CameraMode = 'free' | CameraId;

export interface CameraInfo {
  id: CameraId;
  code: string;
  label: string;
  shortLabel: string;
  zoneHint: string;
}

export const CCTV_CAMERAS: CameraInfo[] = [
  { id: 'cam1', code: 'CAM-01', label: 'КПП / Въезд', shortLabel: 'КПП', zoneHint: 'Периметр, шлагбаум, КамАЗ' },
  { id: 'cam2', code: 'CAM-02', label: 'Внутри склада №1', shortLabel: 'Склад', zoneHint: 'Интерьер, паллеты, ворота' },
  { id: 'cam3', code: 'CAM-03', label: 'Кран / Кладка', shortLabel: 'Стройка', zoneHint: 'Контроль касок и крана' },
  { id: 'cam4', code: 'CAM-04', label: 'Бытовка / Курилка', shortLabel: 'Бытовка', zoneHint: 'Прорабская и слепая зона' },
];

export interface EdgeStatus {
  online: boolean;
  llm_provider: string;
  latency_ms: number;
  bandwidth_kbps: number;
  rtsp_baseline_kbps: number;
  telegram_connected: boolean;
  llm_busy: boolean;
}

export interface SiteDoorsState {
  kpp_locked: boolean;
  warehouse_door_open: boolean;
  warehouse_locked: boolean;
}

export interface TelegramRules {
  helmets: boolean;
  theft: boolean;
  idle_phone: boolean;
  cv_events: boolean;
}

export interface InventoryItem {
  actual: number;
  invoice: number;
}

export interface InventoryState {
  pallets: InventoryItem;
  rebar_bundles: InventoryItem;
}

export interface AttendanceRecord {
  id: string;
  name: string;
  role: string;
  plan: string;
  actual: string;
  late_min: number;
  present: boolean;
}

export interface AttendanceState {
  payroll_count: number;
  camera_count: number;
  ghost_workers: string[];
  records: AttendanceRecord[];
}

export interface FinanceState {
  downtime_loss_kgs: number;
  theft_risk_kgs: number;
  saved_today_kgs: number;
  shift_efficiency_pct: number;
}

export interface CraneState {
  angle_rad: number;
  trolley_pos: number;
  hook_depth: number;
  status: 'active' | 'idle_late_operator' | 'idle_no_materials' | 'paused_weather' | 'night_standby';
}

export interface TruckState {
  x: number;
  z: number;
  rot_y: number;
  state: 'blocked_gate' | 'entering' | 'unloading' | 'departed' | 'approaching';
  barrier_open: boolean;
  cargo_pallets: number;
}

export interface WorkerState {
  id: string;
  name: string;
  role: string;
  x: number;
  z: number;
  rot_y: number;
  moving: boolean;
  carrying_pallet: boolean;
  manual_control: boolean;
  target_zone: string;
  action: ActionType;
  target_worker_id: string | null;
  helmet: boolean;
  energy: number;
  discipline: number;
  stress: number;
  late_min: number;
  schedule: string;
  thought: string;
  memory: string[];
}

export interface AlertItem {
  id: string;
  time: string;
  severity: SeverityType;
  category: AlertCategoryType;
  camera_id: CameraId;
  zone: string;
  x: number;
  z: number;
  title: string;
  ai_summary: string;
  worker_id?: string | null;
  resolved: boolean;
  resolved_by?: string | null;
  telegram_sent: boolean;
}

export interface AgentLogItem {
  id: string;
  time: string;
  worker: string;
  provider: string;
  latency_ms: number;
  text: string;
}

export interface HeatmapState {
  site_work: number;
  warehouse_1: number;
  gate_kpp: number;
  smoke_zone: number;
}

export interface CustomTwinObject {
  id: string;
  label: string;
  role: string;
  world_x: number;
  world_z: number;
  unit_price_kgs: number;
  track_theft: boolean;
}

export type ScanRoleType =
  | 'pallet'
  | 'rebar'
  | 'tools'
  | 'worker'
  | 'warehouse'
  | 'work_zone'
  | 'kpp_door'
  | 'danger_zone'
  | 'ignore';

export const SCAN_ROLE_META: Record<
  ScanRoleType,
  { label: string; color: string; defaultPrice: number; trackable: boolean }
> = {
  pallet: { label: 'Паллета газоблока', color: '#10b981', defaultPrice: 8000, trackable: true },
  rebar: { label: 'Связка арматуры', color: '#38bdf8', defaultPrice: 4500, trackable: true },
  tools: { label: 'Инструмент / ящик', color: '#f59e0b', defaultPrice: 12000, trackable: true },
  worker: { label: 'Рабочий / СИЗ', color: '#a855f7', defaultPrice: 0, trackable: false },
  warehouse: { label: 'Зона склада (ROI)', color: '#eab308', defaultPrice: 0, trackable: false },
  work_zone: { label: 'Зона работ (ROI)', color: '#22c55e', defaultPrice: 0, trackable: false },
  kpp_door: { label: 'Дверь / линия КПП', color: '#ef4444', defaultPrice: 0, trackable: false },
  danger_zone: { label: 'Опасная зона', color: '#f43f5e', defaultPrice: 0, trackable: false },
  ignore: { label: 'Игнорировать', color: '#64748b', defaultPrice: 0, trackable: false },
};

export interface ScannedObject {
  id: string;
  detected_class: string;
  ai_guess: string;
  label: string;
  role: ScanRoleType;
  confidence: number;
  box: [number, number, number, number]; // normalized [x, y, w, h]
  unit_price_kgs: number;
  track_theft: boolean;
  world_x?: number;
  world_z?: number;
  user_edited?: boolean;
}

export interface RoomSceneConfig {
  room_name: string;
  source: string;
  updated_at?: string;
  objects: ScannedObject[];
  snapshot_preview?: string | null;
}

export interface WorldSnapshot {
  tick: number;
  mode: ModeType;
  sitetwin_enabled: boolean;
  llm_engine: LlmEngineType;
  time: string;
  shift_minutes: number;
  is_night: boolean;
  weather: WeatherType;
  active_event: string | null;
  domino_active: boolean;
  inspection_active: boolean;
  doors: SiteDoorsState;
  tg_rules: TelegramRules;
  custom_room_name?: string | null;
  custom_objects?: CustomTwinObject[];
  edge: EdgeStatus;
  inventory: InventoryState;
  attendance: AttendanceState;
  finance: FinanceState;
  crane: CraneState;
  truck: TruckState;
  workers: WorkerState[];
  alerts: AlertItem[];
  agent_logs: AgentLogItem[];
  heatmap: HeatmapState;
}

// --- CV Timeline Types ---

export interface CvBox {
  cls: string;
  role: 'pallet' | 'rebar' | 'phone' | 'worker';
  id?: number;
  conf: number;
  helmet?: boolean;
  hsv_ratio?: number;
  stolen?: boolean;
  box: [number, number, number, number];
}

export interface CvFrame {
  t: number;
  stage: string;
  pallets: number;
  rebar: number;
  work_pallets: number;
  person_present: boolean;
  worker_x: number;
  worker_z: number;
  helmet: boolean;
  phone: boolean;
  carrying: boolean;
  theft_alarm: boolean;
  late_recorded: boolean;
  loss_kgs: number;
  head_pt: [number, number] | null;
  boxes: CvBox[];
}

export interface CvEvent {
  t: number;
  id: string;
  severity: SeverityType;
  zone: string;
  x?: number;
  z?: number;
  title: string;
  summary: string;
}

export interface CvTimeline {
  source: 'real_yolo' | 'mockup_preview';
  models: string[];
  cap_preset: string;
  duration_sec: number;
  invoice: { pallets: number; rebar_bundles: number };
  class_mapping: Array<{ item: string; coco: string; role: string }>;
  zones: Record<string, Array<[number, number]>>;
  kpp_line: [[number, number], [number, number]];
  events: CvEvent[];
  frames: CvFrame[];
}

export interface ShiftReportResponse {
  id: string;
  generated_at: string;
  provider: string;
  latency_ms: number;
  summary_markdown: string;
  kpi: {
    time: string;
    efficiency_pct: number;
    downtime_loss_kgs: number;
    theft_risk_kgs: number;
    saved_today_kgs: number;
    pallets_actual: number;
    pallets_invoice: number;
    payroll_count: number;
    camera_count: number;
  };
  telegram_sent: boolean;
}
