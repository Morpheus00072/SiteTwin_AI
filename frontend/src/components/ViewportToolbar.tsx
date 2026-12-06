import React, { useEffect, useRef, useState } from 'react';
import {
  Brain,
  Camera,
  ChevronDown,
  CloudRain,
  Compass,
  DoorClosed,
  DoorOpen,
  Eye,
  Flame,
  Gamepad2,
  HardHat,
  LayoutGrid,
  Lock,
  Megaphone,
  Moon,
  Package,
  RefreshCw,
  Repeat,
  Scan,
  Send,
  ShieldAlert,
  Sparkles,
  Truck,
  Unlock,
  Video,
  Volume2,
  VolumeX,
  Zap,
} from 'lucide-react';
import { DetectionMode } from '../three/SiteScene';
import { CameraMode, CCTV_CAMERAS, ModeType, WorldSnapshot } from '../types/contract';

interface ViewportToolbarProps {
  snapshot: WorldSnapshot;
  cameraMode: CameraMode;
  quadView: boolean;
  selectedWorkerId: string | null;
  autoDirector: boolean;
  patrol: boolean;
  voiceOn: boolean;
  detectMode: DetectionMode;
  onSetCamera: (mode: CameraMode) => void;
  onOpenQuad: () => void;
  onToggleAutoDirector: () => void;
  onTogglePatrol: () => void;
  onToggleVoice: () => void;
  onSetDetectMode: (m: DetectionMode) => void;
  onChangeMode: (mode: ModeType) => void;
  onTriggerEvent: (eventType: string, prompt?: string) => void;
  onBossOrder: (order: string) => void;
  onSelectWorker: (id: string) => void;
}

type MenuId = 'cams' | 'scenes' | 'orders' | 'people' | 'guard';

const itemCls =
  'w-full flex items-center gap-2 px-2.5 py-1.5 rounded text-[11px] text-left text-slate-200 hover:bg-slate-800 transition-colors';

const SwitchRow: React.FC<{
  icon: React.ReactNode;
  label: string;
  hint?: string;
  on: boolean;
  onClick: () => void;
}> = ({ icon, label, hint, on, onClick }) => (
  <button onClick={onClick} className={`${itemCls} justify-between`}>
    <span className="flex items-center gap-2 min-w-0">
      {icon}
      <span className="min-w-0">
        <span className="block truncate">{label}</span>
        {hint && <span className="block text-[9px] text-slate-500 truncate">{hint}</span>}
      </span>
    </span>
    <span
      className={`shrink-0 text-[9.5px] font-mono px-1.5 py-0.5 rounded border ${
        on
          ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300'
          : 'bg-slate-900 border-slate-700 text-slate-500'
      }`}
    >
      {on ? 'ВКЛ' : 'ВЫКЛ'}
    </span>
  </button>
);

const GroupTitle: React.FC<{ children: React.ReactNode }> = ({ children }) => (
  <div className="px-2.5 pt-1.5 pb-0.5 text-[9px] font-bold uppercase tracking-wider text-slate-500">
    {children}
  </div>
);

/** One compact toolbar over the 3D view: every feature lives in a category dropdown. */
export const ViewportToolbar: React.FC<ViewportToolbarProps> = ({
  snapshot,
  cameraMode,
  quadView,
  selectedWorkerId,
  autoDirector,
  patrol,
  voiceOn,
  detectMode,
  onSetCamera,
  onOpenQuad,
  onToggleAutoDirector,
  onTogglePatrol,
  onToggleVoice,
  onSetDetectMode,
  onChangeMode,
  onTriggerEvent,
  onBossOrder,
  onSelectWorker,
}) => {
  const [open, setOpen] = useState<MenuId | null>(null);
  const [customPrompt, setCustomPrompt] = useState('');
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDoc = (e: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(null);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [open]);

  const { doors, workers, alerts } = snapshot;
  const isSim = snapshot.mode === 'simulation';
  const manualCount = workers.filter((w) => w.manual_control).length;
  const locks = doors.kpp_locked || !doors.warehouse_door_open;
  const camInfo = CCTV_CAMERAS.find((c) => c.id === cameraMode);
  const camAlert = (id: string) =>
    alerts.some((a) => !a.resolved && a.camera_id === id && (a.severity === 'high' || a.severity === 'critical'));
  const anyCamAlert = CCTV_CAMERAS.some((c) => camAlert(c.id));

  const run = (fn: () => void) => () => {
    fn();
    setOpen(null);
  };

  const menuBtn = (id: MenuId, icon: React.ReactNode, label: string, badge?: React.ReactNode) => (
    <button
      onClick={() => setOpen((cur) => (cur === id ? null : id))}
      className={`px-2.5 py-1.5 rounded-md text-[11px] font-semibold border inline-flex items-center gap-1.5 shadow-lg transition-colors ${
        open === id
          ? 'bg-slate-700 border-slate-500 text-white'
          : 'bg-slate-900/92 hover:bg-slate-800 border-slate-700 text-slate-100'
      }`}
    >
      {icon}
      <span>{label}</span>
      {badge}
      <ChevronDown className={`w-3 h-3 text-slate-400 transition-transform ${open === id ? 'rotate-180' : ''}`} />
    </button>
  );

  const panel = (width: string, children: React.ReactNode) => (
    <div
      className={`absolute left-0 top-full mt-1.5 ${width} cmd-panel rounded-lg border-slate-600 shadow-2xl p-1 z-40 max-h-[70vh] overflow-y-auto sc-scroll`}
    >
      {children}
    </div>
  );

  const detLabel: Record<DetectionMode, string> = {
    off: 'Выключены',
    cctv: 'Только в камерах',
    all: 'Везде, и в 3D',
  };

  return (
    <div
      ref={rootRef}
      className="absolute top-2.5 left-3 z-30 flex flex-wrap items-center gap-1.5 max-w-[calc(100%-300px)]"
    >
      {/* Mode switch */}
      <div className="inline-flex p-0.5 rounded-md bg-slate-950/92 border border-slate-700 shadow-lg">
        <button
          onClick={() => onChangeMode('simulation')}
          className={`px-2 py-1 rounded text-[10.5px] font-semibold inline-flex items-center gap-1 ${
            isSim ? 'bg-emerald-500/25 text-emerald-100' : 'text-slate-400 hover:text-white'
          }`}
        >
          <Brain className="w-3 h-3" />
          Симуляция
        </button>
        <button
          onClick={() => onChangeMode('cv')}
          className={`px-2 py-1 rounded text-[10.5px] font-semibold inline-flex items-center gap-1 ${
            !isSim ? 'bg-amber-500/25 text-amber-100' : 'text-slate-400 hover:text-white'
          }`}
        >
          <Video className="w-3 h-3" />
          Камера / CV
        </button>
      </div>

      {/* 1. Cameras */}
      <div className="relative">
        {menuBtn(
          'cams',
          cameraMode === 'free' ? (
            <Compass className="w-3.5 h-3.5 text-emerald-400" />
          ) : (
            <Camera className="w-3.5 h-3.5 text-rose-400" />
          ),
          cameraMode === 'free' ? '3D Свободная' : `${camInfo?.code} ${camInfo?.shortLabel ?? ''}`,
          anyCamAlert ? <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse" /> : undefined
        )}
        {open === 'cams' &&
          panel(
            'w-64',
            <>
              <button
                onClick={run(() => onSetCamera('free'))}
                className={`${itemCls} ${cameraMode === 'free' && !quadView ? 'bg-emerald-500/20 font-semibold' : ''}`}
              >
                <Compass className="w-3.5 h-3.5 text-emerald-400" />
                3D Свободная камера
              </button>
              {CCTV_CAMERAS.map((cam) => (
                <button
                  key={cam.id}
                  onClick={run(() => onSetCamera(cam.id))}
                  className={`${itemCls} justify-between ${
                    cameraMode === cam.id && !quadView ? 'bg-emerald-500/20 font-semibold' : ''
                  }`}
                >
                  <span className="truncate">
                    <span className="font-mono text-emerald-300 mr-1.5">{cam.code}</span>
                    {cam.label}
                  </span>
                  {camAlert(cam.id) && <span className="w-2 h-2 rounded-full bg-rose-500 animate-pulse shrink-0" />}
                </button>
              ))}
              <div className="border-t border-slate-800 my-1" />
              <button onClick={run(onOpenQuad)} className={`${itemCls} text-sky-200`}>
                <LayoutGrid className="w-3.5 h-3.5 text-sky-400" />
                Все 4 камеры (сетка 2×2)
              </button>
            </>
          )}
      </div>

      {isSim && (
        <>
          {/* 2. Scenarios */}
          <div className="relative">
            {menuBtn('scenes', <Zap className="w-3.5 h-3.5 text-amber-400" />, 'Сцены')}
            {open === 'scenes' &&
              panel(
                'w-56',
                <>
                  <button onClick={run(() => onTriggerEvent('inspection'))} className={itemCls}>
                    <ShieldAlert className="w-3.5 h-3.5 text-rose-400" /> Внезапная проверка ТБ
                  </button>
                  <button onClick={run(() => onTriggerEvent('night_theft'))} className={itemCls}>
                    <Moon className="w-3.5 h-3.5 text-indigo-300" /> Ночная кража со склада
                  </button>
                  <button onClick={run(() => onTriggerEvent('delivery_truck'))} className={itemCls}>
                    <Truck className="w-3.5 h-3.5 text-emerald-300" /> Приехала поставка
                  </button>
                  <button onClick={run(() => onTriggerEvent('block_gate'))} className={itemCls}>
                    <Truck className="w-3.5 h-3.5 text-slate-400" /> Затор КамАЗа на КПП
                  </button>
                  <button onClick={run(() => onTriggerEvent('chaos_mode'))} className={itemCls}>
                    <Flame className="w-3.5 h-3.5 text-amber-300" /> Хаос: контроль выключен
                  </button>
                  <button
                    onClick={run(() => onTriggerEvent(snapshot.weather === 'rain' ? 'clear_weather' : 'rain'))}
                    className={itemCls}
                  >
                    <CloudRain className="w-3.5 h-3.5 text-sky-300" />
                    {snapshot.weather === 'rain' ? 'Убрать ливень' : 'Включить ливень'}
                  </button>
                  <div className="border-t border-slate-800 my-1" />
                  <button onClick={run(() => onTriggerEvent('reset_shift'))} className={`${itemCls} text-slate-400`}>
                    <RefreshCw className="w-3.5 h-3.5" /> Сбросить смену на 08:35
                  </button>
                </>
              )}
          </div>

          {/* 3. Boss orders */}
          <div className="relative">
            {menuBtn(
              'orders',
              <Megaphone className="w-3.5 h-3.5 text-emerald-400" />,
              'Приказы',
              locks ? <Lock className="w-3 h-3 text-rose-400" /> : undefined
            )}
            {open === 'orders' &&
              panel(
                'w-60',
                <>
                  <GroupTitle>Бригаде</GroupTitle>
                  <button onClick={run(() => onBossOrder('gather_warehouse'))} className={itemCls}>
                    <Package className="w-3.5 h-3.5 text-amber-400" /> Всех в склад
                  </button>
                  <button onClick={run(() => onBossOrder('check_helmets'))} className={itemCls}>
                    <HardHat className="w-3.5 h-3.5 text-yellow-400" /> Каски всем
                  </button>
                  <button onClick={run(() => onBossOrder('all_unload'))} className={itemCls}>
                    <Truck className="w-3.5 h-3.5 text-sky-400" /> Всем на разгрузку
                  </button>
                  <button onClick={run(() => onBossOrder('bonus_all'))} className={itemCls}>
                    <Sparkles className="w-3.5 h-3.5 text-emerald-400" /> Премия +5 000 сом
                  </button>
                  <GroupTitle>Замки</GroupTitle>
                  <button onClick={() => onBossOrder('toggle_kpp_lock')} className={`${itemCls} justify-between`}>
                    <span className="flex items-center gap-2">
                      {doors.kpp_locked ? (
                        <Lock className="w-3.5 h-3.5 text-rose-400" />
                      ) : (
                        <Unlock className="w-3.5 h-3.5 text-emerald-400" />
                      )}
                      Шлагбаум КПП
                    </span>
                    <span className={`text-[9.5px] font-mono ${doors.kpp_locked ? 'text-rose-300' : 'text-emerald-300'}`}>
                      {doors.kpp_locked ? 'ЗАПЕРТ' : 'открыт'}
                    </span>
                  </button>
                  <button onClick={() => onBossOrder('toggle_wh_door')} className={`${itemCls} justify-between`}>
                    <span className="flex items-center gap-2">
                      {doors.warehouse_door_open ? (
                        <DoorOpen className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <DoorClosed className="w-3.5 h-3.5 text-rose-400" />
                      )}
                      Ворота склада №1
                    </span>
                    <span
                      className={`text-[9.5px] font-mono ${doors.warehouse_door_open ? 'text-emerald-300' : 'text-rose-300'}`}
                    >
                      {doors.warehouse_door_open ? 'открыты' : 'ЗАПЕРТЫ'}
                    </span>
                  </button>
                  <GroupTitle>Свой приказ</GroupTitle>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!customPrompt.trim()) return;
                      onTriggerEvent('custom', customPrompt.trim());
                      setCustomPrompt('');
                      setOpen(null);
                    }}
                    className="flex gap-1 px-1.5 pb-1"
                  >
                    <input
                      value={customPrompt}
                      onChange={(e) => setCustomPrompt(e.target.value)}
                      placeholder="Например: жара +38°C"
                      className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded px-2 py-1 text-[10.5px] text-slate-100 outline-none focus:border-emerald-400"
                    />
                    <button type="submit" className="px-2 rounded bg-emerald-600 hover:bg-emerald-500 text-white">
                      <Send className="w-3 h-3" />
                    </button>
                  </form>
                </>
              )}
          </div>

          {/* 4. People */}
          <div className="relative">
            {menuBtn(
              'people',
              <Gamepad2 className="w-3.5 h-3.5 text-sky-400" />,
              'Люди',
              manualCount > 0 ? <span className="text-[9px] font-mono text-sky-300">🎮{manualCount}</span> : undefined
            )}
            {open === 'people' &&
              panel(
                'w-56',
                <>
                  <GroupTitle>Выбрать — карточка и ручное управление</GroupTitle>
                  {workers.map((w) => (
                    <button
                      key={w.id}
                      onClick={run(() => onSelectWorker(w.id))}
                      className={`${itemCls} justify-between ${selectedWorkerId === w.id ? 'bg-sky-500/20' : ''}`}
                    >
                      <span className="truncate">
                        {w.manual_control ? '🎮 ' : ''}
                        {w.name} <span className="text-slate-500 text-[9.5px]">{w.role}</span>
                      </span>
                      <span className="text-[10px] shrink-0">
                        {w.carrying_pallet ? '📦' : !w.helmet ? '⚠ без каски' : '✓'}
                      </span>
                    </button>
                  ))}
                </>
              )}
          </div>

          {/* 5. AI guard settings */}
          <div className="relative">
            {menuBtn('guard', <Eye className="w-3.5 h-3.5 text-emerald-400" />, 'ИИ-охрана')}
            {open === 'guard' &&
              panel(
                'w-72',
                <>
                  <GroupTitle>Режим наблюдения</GroupTitle>
                  <SwitchRow
                    icon={<Repeat className="w-3.5 h-3.5 text-sky-400 shrink-0" />}
                    label="Авто-обход камер"
                    hint="каждые 8 с, как дежурный на мониторах"
                    on={patrol}
                    onClick={onTogglePatrol}
                  />
                  <SwitchRow
                    icon={<Sparkles className="w-3.5 h-3.5 text-sky-400 shrink-0" />}
                    label="Авто-камера на ЧП"
                    hint="экран сам переходит к нарушению"
                    on={autoDirector}
                    onClick={onToggleAutoDirector}
                  />
                  <SwitchRow
                    icon={
                      voiceOn ? (
                        <Volume2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : (
                        <VolumeX className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                      )
                    }
                    label="Голос охранника ИИ"
                    hint="проговаривает тревоги вслух"
                    on={voiceOn}
                    onClick={onToggleVoice}
                  />
                  <GroupTitle>Рамки детекции (люди и предметы)</GroupTitle>
                  {(['cctv', 'all', 'off'] as DetectionMode[]).map((m) => (
                    <button
                      key={m}
                      onClick={() => onSetDetectMode(m)}
                      className={`${itemCls} justify-between ${detectMode === m ? 'bg-emerald-500/15' : ''}`}
                    >
                      <span className="flex items-center gap-2">
                        <Scan className="w-3.5 h-3.5 text-emerald-400" />
                        {detLabel[m]}
                      </span>
                      {detectMode === m && <span className="text-emerald-300 text-[10px]">●</span>}
                    </button>
                  ))}
                </>
              )}
          </div>
        </>
      )}
    </div>
  );
};
