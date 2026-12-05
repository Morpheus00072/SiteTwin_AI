import React, { useState } from 'react';
import {
  Brain,
  ChevronDown,
  CloudRain,
  Cpu,
  DoorClosed,
  DoorOpen,
  Flame,
  Gamepad2,
  HardHat,
  Lock,
  Megaphone,
  Moon,
  Package,
  RefreshCw,
  ScanLine,
  Send,
  ShieldAlert,
  Sparkles,
  Truck,
  Unlock,
  Video,
  Zap,
} from 'lucide-react';
import { CvEvent, CvFrame, CvTimeline, ModeType, WorldSnapshot } from '../types/contract';
import { CvPlayer } from './CvPlayer';

interface LeftPanelProps {
  snapshot: WorldSnapshot;
  selectedWorkerId: string | null;
  cvTimeline: CvTimeline | null;
  cvVideoUrl: string | null;
  onChangeMode: (mode: ModeType) => void;
  onOpenScanner: () => void;
  onTriggerEvent: (eventType: string, prompt?: string) => void;
  onBossOrder: (order: string) => void;
  onSelectWorker: (wid: string) => void;
  onTriggerLlmNow: () => void;
  onCvFrameSync: (frame: CvFrame, invoicePallets: number) => void;
  onCvEventCrossed: (ev: CvEvent, frameJpeg?: string) => void;
  onCvUploaded: () => void;
}

const DropdownSection: React.FC<{
  title: string;
  icon: React.ReactNode;
  badge?: React.ReactNode;
  defaultOpen?: boolean;
  children: React.ReactNode;
}> = ({ title, icon, badge, defaultOpen = false, children }) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="cmd-card rounded-lg overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-2.5 py-2 flex items-center justify-between gap-1.5 hover:bg-slate-800/60 transition-colors text-left"
      >
        <span className="text-[10.5px] font-semibold text-slate-200 flex items-center gap-1.5 min-w-0 truncate">
          {icon}
          <span className="truncate">{title}</span>
        </span>
        <span className="flex items-center gap-1.5 shrink-0">
          {badge}
          <ChevronDown
            className={`w-3.5 h-3.5 text-slate-400 transition-transform ${open ? 'rotate-180' : ''}`}
          />
        </span>
      </button>
      {open && <div className="px-2.5 pb-2.5 pt-1 border-t border-slate-800/80 space-y-1.5">{children}</div>}
    </section>
  );
};

export const LeftPanel: React.FC<LeftPanelProps> = ({
  snapshot,
  selectedWorkerId,
  cvTimeline,
  cvVideoUrl,
  onChangeMode,
  onOpenScanner,
  onTriggerEvent,
  onBossOrder,
  onSelectWorker,
  onTriggerLlmNow,
  onCvFrameSync,
  onCvEventCrossed,
  onCvUploaded,
}) => {
  const [customPrompt, setCustomPrompt] = useState('');

  const submitCustom = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customPrompt.trim()) return;
    onTriggerEvent('custom', customPrompt.trim());
    setCustomPrompt('');
  };

  const { doors } = snapshot;
  const locksActive = doors.kpp_locked || !doors.warehouse_door_open;
  const manualCount = snapshot.workers.filter((w) => w.manual_control).length;

  return (
    <aside className="w-[265px] xl:w-[280px] shrink-0 cmd-panel border-y-0 border-l-0 flex flex-col h-full overflow-hidden z-10">
      {/* Mode Switcher */}
      <div className="p-2 border-b border-slate-800">
        <div className="grid grid-cols-2 gap-1 p-0.5 rounded-lg bg-slate-950 border border-slate-800">
          <button
            onClick={() => onChangeMode('simulation')}
            className={`flex items-center justify-center gap-1 py-1.5 rounded-md text-[11px] font-semibold transition-colors ${
              snapshot.mode === 'simulation'
                ? 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/50'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Brain className="w-3.5 h-3.5" />
            <span>Симуляция</span>
          </button>
          <button
            onClick={() => onChangeMode('cv')}
            className={`flex items-center justify-center gap-1 py-1.5 rounded-md text-[11px] font-semibold transition-colors ${
              snapshot.mode === 'cv'
                ? 'bg-amber-500/20 text-amber-200 border border-amber-500/50'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Video className="w-3.5 h-3.5" />
            <span>Камера / CV</span>
          </button>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto sc-scroll p-2 space-y-2">
        {snapshot.mode === 'cv' ? (
          <>
            <button
              onClick={onOpenScanner}
              className="w-full py-2 px-2.5 rounded-lg bg-sky-500/18 hover:bg-sky-500/28 border border-sky-400/65 text-sky-100 text-[11px] font-semibold flex items-center justify-center gap-1.5 transition-colors"
            >
              <ScanLine className="w-3.5 h-3.5 text-sky-300" />
              Подключить камеру / Сканер ИИ
            </button>
            <CvPlayer
              timeline={cvTimeline}
              videoUrl={cvVideoUrl}
              active={snapshot.mode === 'cv'}
              tgEventsEnabled={snapshot.sitetwin_enabled && snapshot.tg_rules.cv_events}
              onFrameSync={onCvFrameSync}
              onEventCrossed={onCvEventCrossed}
              onUploaded={onCvUploaded}
            />
          </>
        ) : (
          <>
            {/* Open by default: Compact Scenarios */}
            <DropdownSection
              title="Сценарии"
              icon={<Zap className="w-3.5 h-3.5 text-amber-400 shrink-0" />}
              defaultOpen={true}
              badge={
                <span
                  onClick={(e) => {
                    e.stopPropagation();
                    onTriggerEvent('reset_shift');
                  }}
                  title="Сбросить смену на 08:35"
                  className="text-[9.5px] text-slate-400 hover:text-white inline-flex items-center gap-0.5 px-1"
                >
                  <RefreshCw className="w-2.5 h-2.5" />
                </span>
              }
            >
              <div className="grid grid-cols-2 gap-1">
                <button
                  onClick={() => onTriggerEvent('inspection')}
                  className="flex items-center gap-1.5 px-2 py-1.5 rounded text-[10px] font-medium bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-200 text-left"
                >
                  <ShieldAlert className="w-3 h-3 shrink-0 text-rose-400" />
                  <span>Проверка</span>
                </button>
                <button
                  onClick={() => onTriggerEvent('night_theft')}
                  className="flex items-center gap-1.5 px-2 py-1.5 rounded text-[10px] font-medium bg-indigo-500/15 hover:bg-indigo-500/25 border border-indigo-400/40 text-indigo-200 text-left"
                >
                  <Moon className="w-3 h-3 shrink-0 text-indigo-300" />
                  <span>Кража (ночь)</span>
                </button>
                <button
                  onClick={() => onTriggerEvent('delivery_truck')}
                  className="flex items-center gap-1.5 px-2 py-1.5 rounded text-[10px] font-medium bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-emerald-200 text-left"
                >
                  <Truck className="w-3 h-3 shrink-0 text-emerald-300" />
                  <span>Поставка</span>
                </button>
                <button
                  onClick={() => onTriggerEvent('chaos_mode')}
                  className="flex items-center gap-1.5 px-2 py-1.5 rounded text-[10px] font-medium bg-amber-500/15 hover:bg-amber-500/25 border border-amber-400/40 text-amber-200 text-left"
                >
                  <Flame className="w-3 h-3 shrink-0 text-amber-300" />
                  <span>Хаос (без AI)</span>
                </button>
                <button
                  onClick={() => onTriggerEvent(snapshot.weather === 'rain' ? 'clear_weather' : 'rain')}
                  className="flex items-center gap-1.5 px-2 py-1.5 rounded text-[10px] font-medium bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/40 text-sky-200 text-left"
                >
                  <CloudRain className="w-3 h-3 shrink-0 text-sky-300" />
                  <span>{snapshot.weather === 'rain' ? 'Ясно' : 'Ливень'}</span>
                </button>
                <button
                  onClick={() => onTriggerEvent('block_gate')}
                  className="flex items-center gap-1.5 px-2 py-1.5 rounded text-[10px] font-medium bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-left"
                >
                  <Truck className="w-3 h-3 shrink-0 text-slate-400" />
                  <span>Затор КПП</span>
                </button>
              </div>
            </DropdownSection>

            {/* Open by default: Compact Workers list */}
            <DropdownSection
              title="Люди и управление"
              icon={<Gamepad2 className="w-3.5 h-3.5 text-sky-400 shrink-0" />}
              defaultOpen={true}
              badge={
                <span className="text-[9px] font-mono text-slate-400">
                  {manualCount > 0 ? `🎮 ${manualCount}` : '4 чел'}
                </span>
              }
            >
              <div className="grid grid-cols-2 gap-1">
                {snapshot.workers.map((w) => {
                  const sel = selectedWorkerId === w.id;
                  return (
                    <button
                      key={w.id}
                      onClick={() => onSelectWorker(w.id)}
                      className={`px-2 py-1.5 rounded text-left border transition-colors text-[10.5px] flex items-center justify-between gap-1 ${
                        sel
                          ? 'bg-sky-500/25 border-sky-400 text-white'
                          : !w.helmet
                          ? 'bg-rose-950/35 border-rose-500/55 text-rose-100 hover:bg-rose-950/55'
                          : 'bg-slate-900/90 border-slate-800 text-slate-200 hover:border-slate-600'
                      }`}
                    >
                      <span className="truncate font-medium">
                        {w.manual_control ? '🎮 ' : ''}
                        {w.name}
                      </span>
                      <span className="text-[9px] shrink-0">
                        {w.carrying_pallet ? '📦' : !w.helmet ? '⚠' : '●'}
                      </span>
                    </button>
                  );
                })}
              </div>
            </DropdownSection>

            {/* COLLAPSED by default: Boss Orders & Doors */}
            <DropdownSection
              title="Приказы Главного"
              icon={<Megaphone className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
              defaultOpen={false}
              badge={
                locksActive ? (
                  <span className="text-[9px] font-mono px-1 rounded bg-rose-500/20 text-rose-300">🔒</span>
                ) : undefined
              }
            >
              <div className="grid grid-cols-2 gap-1">
                <button
                  onClick={() => onBossOrder('gather_warehouse')}
                  className="px-2 py-1.5 rounded text-[10px] bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center gap-1"
                >
                  <Package className="w-3 h-3 text-amber-400 shrink-0" />
                  <span className="truncate">Всех в склад</span>
                </button>
                <button
                  onClick={() => onBossOrder('check_helmets')}
                  className="px-2 py-1.5 rounded text-[10px] bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center gap-1"
                >
                  <HardHat className="w-3 h-3 text-yellow-400 shrink-0" />
                  <span className="truncate">Каски всем</span>
                </button>
                <button
                  onClick={() => onBossOrder('all_unload')}
                  className="px-2 py-1.5 rounded text-[10px] bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-200 flex items-center gap-1"
                >
                  <Truck className="w-3 h-3 text-sky-400 shrink-0" />
                  <span className="truncate">Разгрузка</span>
                </button>
                <button
                  onClick={() => onBossOrder('bonus_all')}
                  className="px-2 py-1.5 rounded text-[10px] bg-slate-900 hover:bg-slate-800 border border-slate-700 text-emerald-200 flex items-center gap-1"
                >
                  <Sparkles className="w-3 h-3 text-emerald-400 shrink-0" />
                  <span className="truncate">Премия +5к</span>
                </button>
                <button
                  onClick={() => onBossOrder('toggle_kpp_lock')}
                  className={`px-2 py-1.5 rounded text-[10px] font-semibold border flex items-center gap-1 ${
                    doors.kpp_locked
                      ? 'bg-rose-600/25 border-rose-500 text-rose-200'
                      : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-200'
                  }`}
                >
                  {doors.kpp_locked ? <Lock className="w-3 h-3 text-rose-400" /> : <Unlock className="w-3 h-3 text-emerald-400" />}
                  <span className="truncate">{doors.kpp_locked ? 'КПП заперт' : 'КПП откр.'}</span>
                </button>
                <button
                  onClick={() => onBossOrder('toggle_wh_door')}
                  className={`px-2 py-1.5 rounded text-[10px] font-semibold border flex items-center gap-1 ${
                    !doors.warehouse_door_open
                      ? 'bg-rose-600/25 border-rose-500 text-rose-200'
                      : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-200'
                  }`}
                >
                  {doors.warehouse_door_open ? (
                    <DoorOpen className="w-3 h-3 text-emerald-400" />
                  ) : (
                    <DoorClosed className="w-3 h-3 text-rose-400" />
                  )}
                  <span className="truncate">{doors.warehouse_door_open ? 'Склад откр.' : 'Склад заперт'}</span>
                </button>
              </div>
              <form onSubmit={submitCustom} className="flex gap-1 pt-0.5">
                <input
                  type="text"
                  value={customPrompt}
                  onChange={(e) => setCustomPrompt(e.target.value)}
                  placeholder="Свой приказ бригаде…"
                  className="flex-1 min-w-0 bg-slate-950 border border-slate-700 rounded px-2 py-1 text-[10.5px] text-slate-100 placeholder:text-slate-500 outline-none focus:border-emerald-400"
                />
                <button type="submit" className="px-2 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white">
                  <Send className="w-3 h-3" />
                </button>
              </form>
            </DropdownSection>

            {/* COLLAPSED by default: AI Agent Logs */}
            <DropdownSection
              title="Лента ИИ (мозг)"
              icon={<Cpu className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
              defaultOpen={false}
              badge={
                <span className="text-[9px] font-mono text-emerald-400">
                  {snapshot.edge.llm_busy ? 'думает…' : `${snapshot.edge.latency_ms}ms`}
                </span>
              }
            >
              <div className="flex items-center justify-between text-[9.5px] font-mono text-slate-400 pb-1">
                <span className="truncate">{snapshot.edge.llm_provider}</span>
                <button
                  onClick={onTriggerLlmNow}
                  className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200 shrink-0"
                >
                  Тик LLM
                </button>
              </div>
              <div className="space-y-1 max-h-52 overflow-y-auto sc-scroll">
                {snapshot.agent_logs.slice(0, 8).map((log) => (
                  <div
                    key={log.id}
                    className="rounded p-1.5 bg-slate-950/75 border border-slate-800 border-l-2 border-l-emerald-500/60 text-[9.5px] space-y-0.5"
                  >
                    <div className="flex justify-between font-mono text-[8.5px]">
                      <span className="font-bold text-slate-200">{log.worker}</span>
                      <span className="text-slate-500">{log.time}</span>
                    </div>
                    <p className="text-slate-300 leading-snug">{log.text}</p>
                  </div>
                ))}
              </div>
            </DropdownSection>
          </>
        )}
      </div>
    </aside>
  );
};
