import React, { useCallback, useEffect, useRef, useState } from 'react';
import { AlertOctagon, Camera, ChevronDown, Compass, Flame, LayoutGrid, ShieldOff } from 'lucide-react';
import { CctvOverlay } from './components/CctvOverlay';
import { LeftPanel } from './components/LeftPanel';
import { QuadViewOverlay } from './components/QuadViewOverlay';
import { ReplayBar } from './components/ReplayBar';
import { ReportModal } from './components/ReportModal';
import { RightPanel } from './components/RightPanel';
import { RoomScannerModal } from './components/RoomScannerModal';
import { TopBar } from './components/TopBar';
import { WorkerModal } from './components/WorkerModal';
import { InteractiveObjectId, RoofMode, SiteScene } from './three/SiteScene';
import {
  AlertItem,
  CameraId,
  CameraMode,
  CCTV_CAMERAS,
  CvEvent,
  CvFrame,
  CvTimeline,
  LlmEngineType,
  ModeType,
  ShiftReportResponse,
  TelegramRules,
  WorldSnapshot,
} from './types/contract';
import { sound } from './utils/sound';

const INITIAL_SNAPSHOT: WorldSnapshot = {
  tick: 0,
  mode: 'simulation',
  sitetwin_enabled: true,
  llm_engine: 'auto',
  time: '08:35',
  shift_minutes: 35,
  is_night: false,
  weather: 'clear',
  active_event: 'Опоздание крановщика Эрлана (30 мин) — затор КамАЗа на КПП',
  domino_active: true,
  inspection_active: false,
  doors: { kpp_locked: false, warehouse_door_open: true, warehouse_locked: false },
  tg_rules: { helmets: true, theft: true, idle_phone: false, cv_events: true },
  edge: {
    online: true,
    llm_provider: 'Подключение…',
    latency_ms: 12,
    bandwidth_kbps: 2.8,
    rtsp_baseline_kbps: 4200,
    telegram_connected: false,
    llm_busy: false,
  },
  inventory: { pallets: { actual: 17, invoice: 20 }, rebar_bundles: { actual: 8, invoice: 8 } },
  attendance: {
    payroll_count: 5,
    camera_count: 4,
    ghost_workers: ['Нурлан (не прошел КПП)'],
    records: [
      { id: 'azamat', name: 'Азамат', role: 'Бригадир', plan: '08:00', actual: '07:55', late_min: 0, present: true },
      { id: 'bakyt', name: 'Бакыт', role: 'Каменщик', plan: '08:00', actual: '08:04', late_min: 4, present: true },
      { id: 'erlan', name: 'Эрлан', role: 'Крановщик', plan: '08:00', actual: '08:30', late_min: 30, present: true },
      { id: 'timur', name: 'Тимур', role: 'Кладовщик', plan: '08:00', actual: '08:00', late_min: 0, present: true },
      { id: 'nurlan', name: 'Нурлан', role: 'Разнорабочий', plan: '08:00', actual: 'НЕТ НА КПП', late_min: 35, present: false },
    ],
  },
  finance: { downtime_loss_kgs: 14500, theft_risk_kgs: 24000, saved_today_kgs: 38500, shift_efficiency_pct: 68 },
  crane: { angle_rad: 1.24, trolley_pos: 0.65, hook_depth: 0.35, status: 'idle_late_operator' },
  truck: { x: 14.0, z: -6.0, rot_y: -Math.PI / 2, state: 'blocked_gate', barrier_open: false, cargo_pallets: 4 },
  workers: [
    {
      id: 'azamat', name: 'Азамат', role: 'Бригадир', x: 10.8, z: -2.5, rot_y: -1.2,
      moving: false, carrying_pallet: false, manual_control: false,
      target_zone: 'gate_kpp', action: 'UNLOAD_TRUCK', target_worker_id: null,
      helmet: true, energy: 88, discipline: 95, stress: 28, late_min: 0,
      schedule: '08:00–17:00', thought: 'Проверяю КПП, КамАЗ ждет крановщика', memory: [],
    },
    {
      id: 'bakyt', name: 'Бакыт', role: 'Каменщик', x: -8.5, z: 12.0, rot_y: 0.8,
      moving: false, carrying_pallet: false, manual_control: false,
      target_zone: 'smoke_zone', action: 'SMOKE_BREAK', target_worker_id: null,
      helmet: false, energy: 28, discipline: 40, stress: 15, late_min: 4,
      schedule: '08:00–17:00', thought: 'Азамат на КПП, сниму каску в тени', memory: [],
    },
    {
      id: 'erlan', name: 'Эрлан', role: 'Крановщик', x: 7.2, z: -2.1, rot_y: -1.6,
      moving: false, carrying_pallet: false, manual_control: false,
      target_zone: 'crane_base', action: 'WORK_SITE', target_worker_id: null,
      helmet: true, energy: 74, discipline: 58, stress: 44, late_min: 30,
      schedule: '08:00–17:00', thought: 'Опоздал в пробке, бегу к крану', memory: [],
    },
    {
      id: 'timur', name: 'Тимур', role: 'Кладовщик', x: -11.6, z: -5.9, rot_y: 2.8,
      moving: false, carrying_pallet: false, manual_control: false,
      target_zone: 'warehouse_1', action: 'WORK_SITE', target_worker_id: null,
      helmet: true, energy: 71, discipline: 52, stress: 22, late_min: 0,
      schedule: '08:00–17:00', thought: 'Считаю газоблок на складе: 17 из 20', memory: [],
    },
  ],
  alerts: [],
  agent_logs: [],
  heatmap: { site_work: 0.55, warehouse_1: 0.45, gate_kpp: 0.65, smoke_zone: 0.92 },
};

async function postJson(url: string, body?: object): Promise<Response> {
  return fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
}

function alertMatchesRules(a: AlertItem, rules: TelegramRules): boolean {
  if (a.category === 'theft') return rules.theft;
  if (a.category === 'helmet') return rules.helmets;
  if (a.category === 'idle_phone') return rules.idle_phone;
  return a.severity === 'high' || a.severity === 'critical';
}

export default function App() {
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<SiteScene | null>(null);

  const [liveSnap, setLiveSnap] = useState<WorldSnapshot>(INITIAL_SNAPSHOT);
  const liveSnapRef = useRef<WorldSnapshot>(INITIAL_SNAPSHOT);
  liveSnapRef.current = liveSnap;

  const [wsConnected, setWsConnected] = useState(false);
  const [fps, setFps] = useState(60);

  const [cameraMode, setCameraMode] = useState<CameraMode>('free');
  const [camMenuOpen, setCamMenuOpen] = useState(false);
  const camMenuRef = useRef<HTMLDivElement | null>(null);
  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [scannerOpen, setScannerOpen] = useState(false);
  const [quadView, setQuadView] = useState(false);
  const [autoDirector, setAutoDirector] = useState(true);
  const autoDirectorRef = useRef(true);
  autoDirectorRef.current = autoDirector;

  const [roofMode, setRoofMode] = useState<RoofMode>('auto');
  const [showHeatmap, setShowHeatmap] = useState(false);
  const [showThoughts, setShowThoughts] = useState(true);
  const [selectedWorkerId, setSelectedWorkerId] = useState<string | null>(null);
  const selectedWorkerIdRef = useRef<string | null>(null);
  selectedWorkerIdRef.current = selectedWorkerId;

  const [soundOn, setSoundOn] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // Replay
  const [replayFrames, setReplayFrames] = useState<WorldSnapshot[]>([INITIAL_SNAPSHOT]);
  const [replayIndex, setReplayIndex] = useState<number | null>(null);
  const [replayPlaying, setReplayPlaying] = useState(false);

  // CV
  const [cvTimeline, setCvTimeline] = useState<CvTimeline | null>(null);
  const [cvVideoUrl, setCvVideoUrl] = useState<string | null>(null);
  const [cvActiveFrame, setCvActiveFrame] = useState<CvFrame | null>(null);

  // Report modal
  const [reportOpen, setReportOpen] = useState(false);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportData, setReportData] = useState<ShiftReportResponse | null>(null);
  const [sendingReportTg, setSendingReportTg] = useState(false);
  const [reportTgSent, setReportTgSent] = useState(false);

  const seenAlertIdsRef = useRef<Set<string>>(new Set(['ALT-101', 'ALT-102', 'ALT-103', 'ALT-104']));
  const resolvedIdsRef = useRef<Set<string>>(new Set());
  const lastReplayPushRef = useRef<number>(0);

  const showToast = useCallback((msg: string) => setToast(msg), []);
  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 3400);
    return () => clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    if (!camMenuOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (camMenuRef.current && !camMenuRef.current.contains(e.target as Node)) setCamMenuOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [camMenuOpen]);

  const applyCameraMode = useCallback((mode: CameraMode) => {
    setQuadView(false);
    setCamMenuOpen(false);
    setCameraMode(mode);
    sceneRef.current?.setCameraMode(mode);
  }, []);

  // Interactive 3D object click (KPP barrier / Warehouse #1 roll-up door)
  const handleToggle3DObject = useCallback(
    async (obj: InteractiveObjectId) => {
      sound.playClick();
      const doors = liveSnapRef.current.doors;
      if (obj === 'kpp_barrier') {
        const nextLock = !doors.kpp_locked;
        await postJson('/api/control/doors', { kpp_locked: nextLock });
        showToast(nextLock ? '🔒 Шлагбаум КПП заблокирован!' : '🔓 Шлагбаум КПП открыт!');
      } else if (obj === 'warehouse_door') {
        const nextOpen = !doors.warehouse_door_open;
        await postJson('/api/control/doors', {
          warehouse_door_open: nextOpen,
          warehouse_locked: !nextOpen,
        });
        showToast(nextOpen ? '🚪 Ворота Склада №1 открыты!' : '🔒 Ворота Склада №1 заперты!');
      }
    },
    [showToast]
  );

  // RTS Ground Click-to-Move when selected worker is in Manual Mode
  const handleGroundClick = useCallback(
    async (x: number, z: number) => {
      const wid = selectedWorkerIdRef.current;
      if (!wid) return;
      const w = liveSnapRef.current.workers.find((u) => u.id === wid);
      if (!w || !w.manual_control) return;
      sound.playClick();
      const res = await postJson(`/api/workers/${wid}/move`, { x, z, direct: false });
      const data = await res.json();
      if (data.status === 'blocked_door') {
        showToast('🔒 Проход закрыт — откройте ворота склада или КПП кликом!');
      }
    },
    [showToast]
  );

  // Mount imperative Three.js SiteScene once
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const engine = new SiteScene(el, {
      onSelectWorker: (wid) => {
        setSelectedWorkerId(wid);
        sound.playClick();
      },
      onToggleObject: handleToggle3DObject,
      onGroundClick: handleGroundClick,
      onFpsUpdate: (f) => setFps(f),
    });
    sceneRef.current = engine;
    engine.applySnapshot(INITIAL_SNAPSHOT);
    return () => {
      engine.dispose();
      sceneRef.current = null;
    };
  }, [handleGroundClick, handleToggle3DObject]);

  // Smooth WASD / Arrow Keys continuous loop for manual worker control
  const pressedKeysRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      const k = e.key.toLowerCase();
      if (['w', 'a', 's', 'd', 'ц', 'ф', 'ы', 'в', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) {
        const wid = selectedWorkerIdRef.current;
        const w = liveSnapRef.current.workers.find((u) => u.id === wid);
        if (w?.manual_control) {
          e.preventDefault();
          pressedKeysRef.current.add(k);
        }
      }
    };
    const onUp = (e: KeyboardEvent) => {
      pressedKeysRef.current.delete(e.key.toLowerCase());
    };
    const onBlur = () => pressedKeysRef.current.clear();
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', onBlur);

    let lastBlockedToast = 0;
    const interval = window.setInterval(async () => {
      const keys = pressedKeysRef.current;
      if (keys.size === 0) return;
      const wid = selectedWorkerIdRef.current;
      if (!wid) return;
      const w = liveSnapRef.current.workers.find((u) => u.id === wid);
      if (!w || !w.manual_control) return;

      let dx = 0;
      let dz = 0;
      if (keys.has('w') || keys.has('ц') || keys.has('arrowup')) dz -= 1;
      if (keys.has('s') || keys.has('ы') || keys.has('arrowdown')) dz += 1;
      if (keys.has('a') || keys.has('ф') || keys.has('arrowleft')) dx -= 1;
      if (keys.has('d') || keys.has('в') || keys.has('arrowright')) dx += 1;
      if (dx === 0 && dz === 0) return;
      const len = Math.hypot(dx, dz);
      const step = 0.72; // crisp ~6 m/s walking speed at 120ms tick
      const nx = w.x + (dx / len) * step;
      const nz = w.z + (dz / len) * step;
      try {
        const r = await postJson(`/api/workers/${wid}/move`, { x: nx, z: nz, direct: true });
        const d = await r.json();
        const now = performance.now();
        if ((d.status === 'blocked_warehouse' || d.status === 'blocked_kpp') && now - lastBlockedToast > 2000) {
          lastBlockedToast = now;
          showToast(
            d.status === 'blocked_warehouse'
              ? '🔒 Ворота Склада №1 заперты!'
              : '🔒 КПП заблокирован — вынос невозможен!'
          );
        }
      } catch {
        // ignore transient errors
      }
    }, 120);

    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', onBlur);
      clearInterval(interval);
    };
  }, [showToast]);

  const loadCvAssets = useCallback(async () => {
    try {
      const stRes = await fetch('/api/cv/status');
      if (stRes.ok) {
        const st = await stRes.json();
        setCvVideoUrl(st.video_url ? `${st.video_url}?v=${Date.now()}` : null);
      }
      const tlRes = await fetch('/api/cv/timeline');
      if (tlRes.ok) setCvTimeline(await tlRes.json());
    } catch {
      // ignore
    }
  }, []);

  const loadReplay = useCallback(async () => {
    try {
      const res = await fetch('/api/replay');
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.frames) && data.frames.length > 0) setReplayFrames(data.frames);
      }
    } catch {
      // ignore
    }
  }, []);

  useEffect(() => {
    loadCvAssets();
    loadReplay();
  }, [loadCvAssets, loadReplay]);

  // WebSocket live connection + Auto-Director + Nearest-camera Telegram snapshot
  useEffect(() => {
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let disposed = false;

    const connect = () => {
      if (disposed) return;
      const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
      ws = new WebSocket(`${proto}://${window.location.host}/ws`);
      ws.onopen = () => setWsConnected(true);
      ws.onclose = () => {
        setWsConnected(false);
        if (!disposed) reconnectTimer = window.setTimeout(connect, 1600);
      };
      ws.onerror = () => ws?.close();

      ws.onmessage = (ev) => {
        try {
          const snap: WorldSnapshot = JSON.parse(ev.data);
          setLiveSnap(snap);

          const now = performance.now();
          if (snap.mode === 'simulation' && now - lastReplayPushRef.current >= 1500) {
            lastReplayPushRef.current = now;
            setReplayFrames((prev) => {
              const next = [...prev, snap];
              return next.length > 360 ? next.slice(next.length - 360) : next;
            });
          }

          for (const a of snap.alerts) {
            if (!a.resolved && !seenAlertIdsRef.current.has(a.id)) {
              seenAlertIdsRef.current.add(a.id);
              sound.playAlert(a.severity === 'critical');
              showToast(`🚨 [${a.camera_id.toUpperCase()}] ${a.title}`);

              // Auto-Director: switch camera to the IP camera covering the incident!
              if (
                autoDirectorRef.current &&
                snap.sitetwin_enabled &&
                snap.mode === 'simulation' &&
                (a.severity === 'high' || a.severity === 'critical')
              ) {
                applyCameraMode(a.camera_id);
              }

              // Capture JPEG directly from the incident's nearest camera (cam1..cam4) & push to Telegram!
              if (
                snap.sitetwin_enabled &&
                snap.edge.telegram_connected &&
                alertMatchesRules(a, snap.tg_rules) &&
                sceneRef.current
              ) {
                sceneRef.current.captureFrame(a.camera_id).then((img) => {
                  postJson(`/api/alerts/${a.id}/screenshot`, { image_base64: img }).catch(() => {});
                });
              }
            }

            if (a.resolved && !resolvedIdsRef.current.has(a.id)) {
              resolvedIdsRef.current.add(a.id);
              if (a.resolved_by?.startsWith('Telegram')) {
                sound.playResolved();
                showToast(`✅ ${a.id} устранено из ${a.resolved_by}! Маяк стал зеленым.`);
              }
            }
          }
        } catch {
          // ignore
        }
      };
    };

    connect();
    return () => {
      disposed = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    };
  }, [applyCameraMode, showToast]);

  const shownSnap =
    replayIndex !== null && replayFrames[replayIndex] ? replayFrames[replayIndex] : liveSnap;

  useEffect(() => {
    if (shownSnap.mode === 'simulation') sceneRef.current?.applySnapshot(shownSnap);
  }, [shownSnap]);

  useEffect(() => {
    const sel = liveSnap.workers.find((w) => w.id === selectedWorkerId);
    sceneRef.current?.setSelectedWorker(selectedWorkerId, Boolean(sel?.manual_control));
  }, [selectedWorkerId, liveSnap.workers]);

  useEffect(() => { sceneRef.current?.setShowHeatmap(showHeatmap); }, [showHeatmap]);
  useEffect(() => { sceneRef.current?.setShowThoughts(showThoughts); }, [showThoughts]);
  useEffect(() => { sceneRef.current?.setRoofMode(roofMode); }, [roofMode]);

  useEffect(() => {
    if (replayIndex === null || !replayPlaying) return;
    const id = window.setInterval(() => {
      setReplayIndex((cur) => {
        if (cur === null) return null;
        if (cur >= replayFrames.length - 1) { setReplayPlaying(false); return null; }
        return cur + 1;
      });
    }, 260);
    return () => clearInterval(id);
  }, [replayIndex, replayPlaying, replayFrames.length]);

  const displaySnap: WorldSnapshot =
    liveSnap.mode === 'cv' && cvActiveFrame && cvTimeline
      ? {
          ...liveSnap,
          inventory: {
            pallets: { actual: cvActiveFrame.pallets, invoice: cvTimeline.invoice.pallets },
            rebar_bundles: { actual: cvActiveFrame.rebar, invoice: cvTimeline.invoice.rebar_bundles },
          },
          finance: {
            ...liveSnap.finance,
            downtime_loss_kgs: cvActiveFrame.loss_kgs,
            theft_risk_kgs: cvActiveFrame.theft_alarm ? 8000 : 0,
            shift_efficiency_pct: cvActiveFrame.theft_alarm ? 34 : !cvActiveFrame.helmet ? 52 : 86,
          },
        }
      : shownSnap;

  // --- Handlers ---

  const handleToggleSiteTwin = useCallback(async () => {
    sound.playClick();
    const next = !liveSnap.sitetwin_enabled;
    await postJson('/api/control/sitetwin', { enabled: next });
    showToast(
      next
        ? '🟢 SiteTwin AI ВКЛЮЧЕН — камеры и Telegram-пуши активны'
        : '🔴 SiteTwin AI ВЫКЛЮЧЕН — слепой режим (пуши в Telegram на паузе)'
    );
  }, [liveSnap.sitetwin_enabled, showToast]);

  const handleToggleNight = useCallback(async () => {
    sound.playClick();
    await postJson('/api/control/night', { is_night: !liveSnap.is_night });
  }, [liveSnap.is_night]);

  const handleToggleRain = useCallback(async () => {
    sound.playClick();
    await postJson('/api/control/weather', { weather: liveSnap.weather === 'rain' ? 'clear' : 'rain' });
  }, [liveSnap.weather]);

  const handleChangeMode = useCallback(
    async (mode: ModeType) => {
      sound.playClick();
      setReplayIndex(null);
      setReplayPlaying(false);
      setSelectedWorkerId(null);
      setQuadView(false);
      await postJson('/api/control/mode', { mode });
      if (mode === 'cv') applyCameraMode('free');
    },
    [applyCameraMode]
  );

  const handleTriggerEvent = useCallback(
    async (eventType: string, prompt?: string) => {
      sound.playClick();
      setReplayIndex(null);
      setReplayPlaying(false);
      await postJson('/api/control/event', { event_type: eventType, prompt });
      if (eventType === 'reset_shift' || eventType === 'domino_demo') {
        seenAlertIdsRef.current = new Set(['ALT-101', 'ALT-102', 'ALT-103', 'ALT-104']);
        resolvedIdsRef.current.clear();
        loadReplay();
        showToast('↻ Смена сброшена на 08:35');
      } else if (eventType === 'night_theft') {
        applyCameraMode('cam2'); // Jump right inside Warehouse #1!
        showToast('🌙 Ночная кража — камера переведена внутрь Склада №1 (CAM-02)');
      } else if (eventType === 'delivery_truck') {
        applyCameraMode('cam1');
        showToast('🚚 Поставка КамАЗа — смотрим на КПП (CAM-01)');
      } else if (eventType === 'chaos_mode') {
        applyCameraMode('free');
        showToast('😴 Контроль отключен — бригада разбредается');
      } else if (eventType === 'inspection') {
        showToast('🚨 Приехала внезапная проверка по ТБ!');
      } else if (eventType === 'block_gate') {
        applyCameraMode('cam1');
      }
    },
    [applyCameraMode, loadReplay, showToast]
  );

  const handleBossOrder = useCallback(
    async (order: string) => {
      sound.playClick();
      const res = await postJson('/api/control/boss-order', { order });
      const data = await res.json();
      if (order === 'gather_warehouse') applyCameraMode('cam2');
      if (order === 'all_unload') applyCameraMode('cam1');
      showToast(`📣 ${data.message}`);
    },
    [applyCameraMode, showToast]
  );

  const handleSelectWorker = useCallback(
    (wid: string) => {
      setSelectedWorkerId(wid);
      setQuadView(false);
      if (cameraMode === 'free') {
        const w = liveSnapRef.current.workers.find((x) => x.id === wid);
        if (w) sceneRef.current?.flyTo(w.x, w.z, 9.5);
      }
    },
    [cameraMode]
  );

  const handleToggleWorkerManual = useCallback(
    async (wid: string, enabled: boolean) => {
      sound.playClick();
      await postJson(`/api/workers/${wid}/manual`, { enabled });
      showToast(
        enabled
          ? '🎮 Ручной режим ВКЛ: ходите WASD или кликайте по полу в 3D!'
          : '🤖 Рабочий возвращен под управление ИИ'
      );
    },
    [showToast]
  );

  const handleManualAction = useCallback(
    async (wid: string, action: string, zone?: string) => {
      sound.playClick();
      const res = await postJson(`/api/workers/${wid}/action`, { action, zone });
      const data = await res.json();
      if (data.message) showToast(data.message);
    },
    [showToast]
  );

  const handleSendWorkerCommand = useCallback(
    async (wid: string, message: string) => {
      sound.playClick();
      await postJson(`/api/workers/${wid}/command`, { message });
      showToast('🎤 Команда отправлена — агент пересчитывает решение…');
    },
    [showToast]
  );

  const handleFocusAlert = useCallback(
    (a: AlertItem) => {
      sound.playClick();
      if (cameraMode === 'free') {
        sceneRef.current?.flyTo(a.x, a.z, 9.5);
      } else {
        applyCameraMode(a.camera_id);
      }
    },
    [applyCameraMode, cameraMode]
  );

  const handleResolveAlert = useCallback(
    async (alertId: string) => {
      sound.playResolved();
      await postJson(`/api/alerts/${alertId}/resolve`, { resolved_by: 'Web Dashboard' });
      showToast(`✅ Инцидент ${alertId} устранен — маяк стал зеленым!`);
    },
    [showToast]
  );

  const handleDispatchForeman = useCallback(
    async (alertId: string) => {
      sound.playClick();
      const res = await postJson(`/api/alerts/${alertId}/dispatch`);
      const data = await res.json();
      showToast(`📢 ${data.message}`);
    },
    [showToast]
  );

  const handleSendAlertTelegram = useCallback(
    async (alertId: string) => {
      if (!sceneRef.current) return;
      const alert = liveSnapRef.current.alerts.find((a) => a.id === alertId);
      const img = await sceneRef.current.captureFrame(alert?.camera_id);
      const res = await postJson(`/api/alerts/${alertId}/send-telegram`, { image_base64: img });
      const data = await res.json();
      if (data.telegram_sent) {
        showToast(`✈ Фото с ${(alert?.camera_id || '3D').toUpperCase()} отправлено боссу в Telegram!`);
      } else {
        showToast(
          data.telegram_connected
            ? '⚠ Нажмите /start в вашем Telegram-боте (chat_id еще не сохранен)'
            : '⚠ Укажите TELEGRAM_BOT_TOKEN в .env'
        );
      }
    },
    [showToast]
  );

  const handleUpdateTgRules = useCallback(async (next: TelegramRules) => {
    sound.playClick();
    await postJson('/api/control/tg-rules', next);
  }, []);

  const handleCvFrameSync = useCallback((frame: CvFrame, invoicePallets: number) => {
    sceneRef.current?.applyCvFrame(frame, invoicePallets);
    setCvActiveFrame((prev) =>
      !prev ||
      prev.pallets !== frame.pallets ||
      prev.helmet !== frame.helmet ||
      prev.theft_alarm !== frame.theft_alarm ||
      prev.loss_kgs !== frame.loss_kgs ||
      prev.stage !== frame.stage
        ? frame
        : prev
    );
  }, []);

  // Push real CV video/canvas frame to boss's Telegram when crossing high/critical event!
  const handleCvEventCrossed = useCallback(
    (ev: CvEvent, frameJpeg?: string) => {
      if (ev.severity === 'critical' || ev.severity === 'high') {
        sound.playAlert(ev.severity === 'critical');
        const snap = liveSnapRef.current;
        if (snap.sitetwin_enabled && snap.tg_rules.cv_events && snap.edge.telegram_connected) {
          const category = ev.severity === 'critical' ? 'theft' : 'helmet';
          postJson('/api/cv/trigger-alert', {
            id: ev.id,
            title: ev.title,
            severity: ev.severity,
            category,
            zone: ev.zone,
            x: ev.x ?? 12.0,
            z: ev.z ?? -6.0,
            ai_summary: ev.summary,
            image_base64: frameJpeg,
          }).catch(() => {});
          showToast(`🎥✈ CV [${ev.id}]: ${ev.title} → фото в Telegram!`);
          return;
        }
      }
      showToast(`🎥 CV [${ev.id}]: ${ev.title}`);
    },
    [showToast]
  );

  const handleOpenReport = useCallback(async () => {
    sound.playClick();
    setReportOpen(true);
    setReportLoading(true);
    setReportTgSent(false);
    try {
      const res = await postJson('/api/report/generate', { send_telegram: false });
      if (res.ok) setReportData(await res.json());
    } finally {
      setReportLoading(false);
    }
  }, []);

  const handleSendReportTelegram = useCallback(async () => {
    if (!reportData) return;
    setSendingReportTg(true);
    try {
      const res = await postJson('/api/report/send-telegram', {
        summary_markdown: reportData.summary_markdown,
      });
      const data = await res.json();
      if (data.telegram_sent) {
        setReportTgSent(true);
        showToast('✈ Executive Report отправлен владельцу в Telegram!');
      } else {
        showToast('⚠ Telegram не подключен — проверьте TELEGRAM_BOT_TOKEN в .env и /start');
      }
    } finally {
      setSendingReportTg(false);
    }
  }, [reportData, showToast]);

  const registerQuadCanvases = useCallback(
    (targets: Partial<Record<CameraId, HTMLCanvasElement | null>> | null) => {
      sceneRef.current?.setQuadTargets(targets);
    },
    []
  );

  // Director Hotkeys 1–6
  const handleHotkey = useCallback(
    (num: 1 | 2 | 3 | 4 | 5 | 6) => {
      if (num === 1) {
        handleChangeMode('simulation');
        handleTriggerEvent('domino_demo');
        applyCameraMode('free');
        setShowHeatmap(false);
      } else if (num === 2) {
        handleChangeMode(liveSnap.mode === 'cv' ? 'simulation' : 'cv');
      } else if (num === 3) {
        handleToggleSiteTwin();
      } else if (num === 4) {
        if (liveSnap.mode !== 'simulation') handleChangeMode('simulation');
        handleTriggerEvent('inspection');
      } else if (num === 5) {
        if (liveSnap.mode !== 'simulation') handleChangeMode('simulation');
        if (!liveSnap.is_night) handleTriggerEvent('night_theft');
        else handleToggleRain();
      } else if (num === 6) {
        setQuadView((q) => !q);
      }
    },
    [applyCameraMode, handleChangeMode, handleToggleRain, handleToggleSiteTwin, handleTriggerEvent, liveSnap.is_night, liveSnap.mode]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key >= '1' && e.key <= '6') {
        e.preventDefault();
        handleHotkey(parseInt(e.key, 10) as 1 | 2 | 3 | 4 | 5 | 6);
      } else if (e.key === 'Escape') {
        setSelectedWorkerId(null);
        setReportOpen(false);
        setScannerOpen(false);
        setQuadView(false);
        setCamMenuOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleHotkey]);

  const cycleRoofMode = () => {
    setRoofMode((m) => (m === 'auto' ? 'open' : m === 'open' ? 'closed' : 'auto'));
  };

  const selectedWorker =
    selectedWorkerId && displaySnap.mode === 'simulation'
      ? displaySnap.workers.find((w) => w.id === selectedWorkerId) ?? null
      : null;

  return (
    <div className="h-screen w-screen flex flex-col bg-obsidian overflow-hidden">
      <TopBar
        snapshot={displaySnap}
        wsConnected={wsConnected}
        fps={fps}
        leftOpen={leftOpen}
        rightOpen={rightOpen}
        showHeatmap={showHeatmap}
        showThoughts={showThoughts}
        quadView={quadView}
        autoDirector={autoDirector}
        roofMode={roofMode}
        soundOn={soundOn}
        onToggleLeft={() => setLeftOpen((v) => !v)}
        onToggleRight={() => setRightOpen((v) => !v)}
        onToggleSiteTwin={handleToggleSiteTwin}
        onOpenScanner={() => {
          sound.playClick();
          setScannerOpen(true);
        }}
        onToggleNight={handleToggleNight}
        onToggleRain={handleToggleRain}
        onToggleHeatmap={() => setShowHeatmap((v) => !v)}
        onToggleThoughts={() => setShowThoughts((v) => !v)}
        onToggleQuadView={() => setQuadView((v) => !v)}
        onToggleAutoDirector={() => {
          setAutoDirector((v) => {
            showToast(!v ? '✨ Авто-переключение камеры на ЧП: ВКЛ' : 'Авто-переключение камеры: ВЫКЛ');
            return !v;
          });
        }}
        onCycleRoofMode={cycleRoofMode}
        onChangeLlmEngine={(engine: LlmEngineType) => {
          postJson('/api/control/llm-engine', { engine });
          showToast(`🧠 Движок LLM: ${engine.toUpperCase()}`);
        }}
        onToggleSound={() => {
          sound.enabled = !soundOn;
          setSoundOn(!soundOn);
          if (!soundOn) sound.playClick();
        }}
      />

      <main className="flex-1 flex min-h-0 overflow-hidden">
        {leftOpen && (
          <LeftPanel
            snapshot={displaySnap}
            selectedWorkerId={selectedWorkerId}
            cvTimeline={cvTimeline}
            cvVideoUrl={cvVideoUrl}
            onChangeMode={handleChangeMode}
            onOpenScanner={() => {
              sound.playClick();
              setScannerOpen(true);
            }}
            onTriggerEvent={handleTriggerEvent}
            onBossOrder={handleBossOrder}
            onSelectWorker={handleSelectWorker}
            onTriggerLlmNow={() => postJson('/api/control/llm-now')}
            onCvFrameSync={handleCvFrameSync}
            onCvEventCrossed={handleCvEventCrossed}
            onCvUploaded={() => {
              loadCvAssets();
              showToast('✅ CV-файл загружен и подключен к 3D!');
            }}
          />
        )}

        {/* Center 3D Digital Twin & IP Cameras Viewport */}
        <section className="flex-1 relative min-w-0 bg-[#0b1320] overflow-hidden">
          <div ref={viewportRef} className="absolute inset-0" />

          {/* Clean Single Camera Dropdown (Free 3D + CAM-01..04) */}
          <div ref={camMenuRef} className="absolute top-2.5 left-3 z-20 flex items-center gap-1.5">
            <div className="relative">
              <button
                onClick={() => setCamMenuOpen((v) => !v)}
                className="px-2.5 py-1.5 rounded-md text-[11px] font-semibold bg-slate-900/92 hover:bg-slate-800 border border-slate-700 text-slate-100 inline-flex items-center gap-1.5 shadow-lg"
              >
                {cameraMode === 'free' ? (
                  <>
                    <Compass className="w-3.5 h-3.5 text-emerald-400" />
                    <span>3D Свободная</span>
                  </>
                ) : (
                  <>
                    <Camera className="w-3.5 h-3.5 text-rose-400" />
                    <span className="font-mono">
                      {CCTV_CAMERAS.find((c) => c.id === cameraMode)?.code}
                    </span>
                    <span className="text-emerald-300 font-normal hidden sm:inline">
                      {CCTV_CAMERAS.find((c) => c.id === cameraMode)?.shortLabel}
                    </span>
                  </>
                )}
                <ChevronDown className={`w-3 h-3 text-slate-400 transition-transform ${camMenuOpen ? 'rotate-180' : ''}`} />
              </button>

              {camMenuOpen && (
                <div className="absolute left-0 mt-1.5 w-60 cmd-panel rounded-lg border-slate-600 shadow-2xl p-1 space-y-0.5 z-40">
                  <button
                    onClick={() => applyCameraMode('free')}
                    className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded text-[11px] text-left ${
                      cameraMode === 'free' && !quadView
                        ? 'bg-emerald-500/20 text-emerald-200 font-semibold'
                        : 'text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    <span className="inline-flex items-center gap-1.5">
                      <Compass className="w-3.5 h-3.5 text-emerald-400" />
                      3D Свободная камера
                    </span>
                    <span className="text-[9px] font-mono text-slate-500">Orbit</span>
                  </button>
                  <div className="border-t border-slate-800 my-0.5" />
                  {CCTV_CAMERAS.map((cam) => {
                    const hasAlert = displaySnap.alerts.some(
                      (a) => !a.resolved && a.camera_id === cam.id && (a.severity === 'high' || a.severity === 'critical')
                    );
                    const active = cameraMode === cam.id && !quadView;
                    return (
                      <button
                        key={cam.id}
                        onClick={() => applyCameraMode(cam.id)}
                        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded text-[11px] text-left ${
                          active
                            ? 'bg-emerald-500/20 text-white font-semibold'
                            : 'text-slate-200 hover:bg-slate-800'
                        }`}
                      >
                        <span className="min-w-0 truncate">
                          <span className="font-mono text-emerald-300 mr-1.5">{cam.code}</span>
                          <span>{cam.label}</span>
                        </span>
                        {hasAlert && <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse shrink-0" />}
                      </button>
                    );
                  })}
                  <div className="border-t border-slate-800 my-0.5" />
                  <button
                    onClick={() => {
                      setCamMenuOpen(false);
                      setQuadView(true);
                    }}
                    className="w-full flex items-center gap-1.5 px-2.5 py-1.5 rounded text-[11px] text-sky-200 hover:bg-slate-800"
                  >
                    <LayoutGrid className="w-3.5 h-3.5 text-sky-400" />
                    Все 4 камеры (сетка 2×2)
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Minimal Status Badges (only critical active states) */}
          {cameraMode === 'free' && !quadView && (
            <div className="absolute top-2.5 right-3 z-10 flex flex-col items-end gap-1.5 max-w-[280px] pointer-events-none">
              {!displaySnap.sitetwin_enabled && displaySnap.mode === 'simulation' && (
                <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-rose-950/90 border border-rose-500 text-rose-100 text-[10px] font-semibold">
                  <ShieldOff className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                  <span>AI и Telegram отключены</span>
                </div>
              )}
              {displaySnap.inspection_active && (
                <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-rose-600/90 border border-rose-300 text-white text-[10px] font-bold animate-pulse">
                  <AlertOctagon className="w-3.5 h-3.5 shrink-0" />
                  <span>ПРОВЕРКА ПО ТБ!</span>
                </div>
              )}
              {showHeatmap && (
                <div className="px-2 py-1 rounded-md bg-slate-950/88 border border-amber-500/50 text-[9.5px] font-mono text-slate-200 flex items-center gap-2">
                  <Flame className="w-3 h-3 text-amber-400" />
                  <span>Курилка: <b className="text-rose-400">{Math.round(displaySnap.heatmap.smoke_zone * 100)}%</b></span>
                  <span>Склад: <b className="text-sky-400">{Math.round(displaySnap.heatmap.warehouse_1 * 100)}%</b></span>
                </div>
              )}
            </div>
          )}

          {/* Toast */}
          {toast && (
            <div className="absolute top-12 left-1/2 -translate-x-1/2 z-40 px-3 py-1.5 rounded-lg bg-slate-900/95 border border-emerald-400/60 text-xs text-slate-100 shadow-xl max-w-[88%] truncate">
              {toast}
            </div>
          )}

          {/* Fixed IP Camera HUD Overlay */}
          {cameraMode !== 'free' && !quadView && (
            <CctvOverlay
              cameraId={cameraMode}
              shiftTime={displaySnap.time}
              onSelectCamera={(id) => applyCameraMode(id)}
              onOpenQuad={() => setQuadView(true)}
              onResetPtz={() => sceneRef.current?.resetPtz()}
              onExit={() => applyCameraMode('free')}
            />
          )}

          {/* 2x2 NVR Quad-View Security Monitor */}
          {quadView && (
            <QuadViewOverlay
              shiftTime={displaySnap.time}
              alerts={displaySnap.alerts}
              onRegisterCanvases={registerQuadCanvases}
              onSelectCamera={(id) => applyCameraMode(id)}
              onClose={() => setQuadView(false)}
            />
          )}

          {/* Worker Interactive / Manual Control Card */}
          {selectedWorker && !quadView && (
            <WorkerModal
              worker={selectedWorker}
              onClose={() => setSelectedWorkerId(null)}
              onSendCommand={handleSendWorkerCommand}
              onToggleManual={handleToggleWorkerManual}
              onManualAction={handleManualAction}
            />
          )}

          {/* Bottom Digital Twin Replay + Director Hotkeys */}
          {liveSnap.mode === 'simulation' && !quadView && (
            <ReplayBar
              replayFrames={replayFrames}
              replayIndex={replayIndex}
              replayPlaying={replayPlaying}
              liveTime={liveSnap.time}
              onScrub={(idx) => {
                setReplayPlaying(false);
                setReplayIndex(idx >= replayFrames.length - 1 ? null : idx);
              }}
              onReturnLive={() => {
                setReplayPlaying(false);
                setReplayIndex(null);
              }}
              onToggleReplayPlay={() => {
                if (replayIndex === null) { setReplayIndex(0); setReplayPlaying(true); }
                else setReplayPlaying((p) => !p);
              }}
              onOpenReport={handleOpenReport}
              onHotkey={handleHotkey}
            />
          )}
        </section>

        {rightOpen && (
          <RightPanel
            snapshot={displaySnap}
            onSelectWorker={handleSelectWorker}
            onFocusAlert={handleFocusAlert}
            onResolveAlert={handleResolveAlert}
            onDispatchForeman={handleDispatchForeman}
            onSendAlertTelegram={handleSendAlertTelegram}
            onUpdateTgRules={handleUpdateTgRules}
          />
        )}
      </main>

      <RoomScannerModal
        open={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onApplied={(summary) => {
          sound.playResolved();
          showToast(`✅ ${summary}`);
        }}
      />

      <ReportModal
        open={reportOpen}
        loading={reportLoading}
        report={reportData}
        sendingTg={sendingReportTg}
        tgSent={reportTgSent}
        onClose={() => setReportOpen(false)}
        onSendTelegram={handleSendReportTelegram}
      />
    </div>
  );
}
