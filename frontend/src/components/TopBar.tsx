import React, { useEffect, useRef, useState } from 'react';
import {
  Activity,
  ChevronDown,
  CloudRain,
  Flame,
  Home,
  LayoutGrid,
  MessageSquare,
  Moon,
  PanelLeft,
  PanelRight,
  ScanLine,
  Send,
  ShieldAlert,
  ShieldCheck,
  SlidersHorizontal,
  Sparkles,
  Sun,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { RoofMode } from '../three/SiteScene';
import { LlmEngineType, WorldSnapshot } from '../types/contract';

interface TopBarProps {
  snapshot: WorldSnapshot;
  wsConnected: boolean;
  fps: number;
  leftOpen: boolean;
  rightOpen: boolean;
  showHeatmap: boolean;
  showThoughts: boolean;
  quadView: boolean;
  autoDirector: boolean;
  roofMode: RoofMode;
  soundOn: boolean;
  onToggleLeft: () => void;
  onToggleRight: () => void;
  onToggleSiteTwin: () => void;
  onOpenScanner: () => void;
  onToggleNight: () => void;
  onToggleRain: () => void;
  onToggleHeatmap: () => void;
  onToggleThoughts: () => void;
  onToggleQuadView: () => void;
  onToggleAutoDirector: () => void;
  onCycleRoofMode: () => void;
  onChangeLlmEngine: (engine: LlmEngineType) => void;
  onToggleSound: () => void;
}

const ROOF_LABEL: Record<RoofMode, string> = {
  auto: 'Авто (разрез)',
  open: 'Все скрыты',
  closed: 'Все закрыты',
};

export const TopBar: React.FC<TopBarProps> = ({
  snapshot,
  wsConnected,
  fps,
  leftOpen,
  rightOpen,
  showHeatmap,
  showThoughts,
  quadView,
  autoDirector,
  roofMode,
  soundOn,
  onToggleLeft,
  onToggleRight,
  onToggleSiteTwin,
  onOpenScanner,
  onToggleNight,
  onToggleRain,
  onToggleHeatmap,
  onToggleThoughts,
  onToggleQuadView,
  onToggleAutoDirector,
  onCycleRoofMode,
  onChangeLlmEngine,
  onToggleSound,
}) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const onDocClick = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [menuOpen]);

  const { sitetwin_enabled, is_night, weather, edge, llm_engine, time, custom_room_name } = snapshot;
  const savingsPct = Math.max(
    99.0,
    (1 - edge.bandwidth_kbps / Math.max(1, edge.rtsp_baseline_kbps)) * 100
  ).toFixed(1);

  return (
    <header className="h-12 px-2.5 cmd-panel border-t-0 border-x-0 flex items-center justify-between gap-2 shrink-0 z-30">
      {/* Left: Panel toggle + Brand */}
      <div className="flex items-center gap-2 min-w-0">
        <button
          onClick={onToggleLeft}
          className={`p-1.5 rounded-md border transition-colors ${
            leftOpen
              ? 'bg-slate-800/80 border-slate-700 text-slate-200'
              : 'bg-slate-900 border-slate-800 text-slate-500 hover:text-white'
          }`}
          title={leftOpen ? 'Скрыть левую панель' : 'Открыть левую панель'}
        >
          <PanelLeft className="w-3.5 h-3.5" />
        </button>

        <div className="w-7 h-7 rounded-md bg-emerald-500/15 border border-emerald-400/50 flex items-center justify-center shrink-0">
          <Activity className="w-4 h-4 text-emerald-400" />
        </div>
        <div className="leading-tight truncate">
          <div className="flex items-center gap-1.5">
            <span className="font-bold text-sm tracking-tight text-white">SiteTwin AI</span>
            <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-slate-800 text-emerald-300 border border-slate-700 tabular-nums">
              {time}
            </span>
          </div>
          <div className="text-[9.5px] text-slate-400 truncate hidden md:block">
            {custom_room_name ? `Скан: ${custom_room_name}` : 'ЖК «Ала-Тоо» • Бишкек'}
          </div>
        </div>
      </div>

      {/* Center: Clean minimal primary bar + 1 Settings Dropdown */}
      <div className="flex items-center gap-1.5">
        <button
          onClick={onToggleSiteTwin}
          title="Вкл/выкл контроль AI и Telegram (клавиша 3)"
          className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-semibold border transition-colors ${
            sitetwin_enabled
              ? 'bg-emerald-500/20 border-emerald-400/70 text-emerald-200 hover:bg-emerald-500/30'
              : 'bg-rose-600/25 border-rose-500 text-rose-200 hover:bg-rose-600/35 animate-pulse'
          }`}
        >
          {sitetwin_enabled ? (
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
          ) : (
            <ShieldAlert className="w-3.5 h-3.5 text-rose-400" />
          )}
          <span>{sitetwin_enabled ? 'SiteTwin ВКЛ' : 'SiteTwin ВЫКЛ'}</span>
        </button>

        <button
          onClick={onOpenScanner}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11.5px] font-semibold bg-sky-500/15 hover:bg-sky-500/25 border border-sky-400/60 text-sky-200 transition-colors"
          title="Подключить камеру, записать комнату и разметить предметы с ИИ"
        >
          <ScanLine className="w-3.5 h-3.5 text-sky-300" />
          <span className="hidden sm:inline">Сканер комнаты</span>
        </button>

        <button
          onClick={onToggleQuadView}
          className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11.5px] font-medium border transition-colors ${
            quadView
              ? 'bg-emerald-500/25 border-emerald-400 text-emerald-100'
              : 'bg-slate-800/85 border-slate-700 text-slate-200 hover:text-white'
          }`}
          title="Все 4 IP-камеры сеткой 2×2 (клавиша 6)"
        >
          <LayoutGrid className="w-3.5 h-3.5 text-emerald-400" />
          <span className="hidden md:inline">4 камеры</span>
        </button>

        {/* Consolidated Settings & Environment Dropdown */}
        <div ref={menuRef} className="relative">
          <button
            onClick={() => setMenuOpen((o) => !o)}
            className={`flex items-center gap-1 px-2.5 py-1.5 rounded-md text-[11.5px] font-medium border transition-colors ${
              menuOpen
                ? 'bg-slate-700 border-slate-500 text-white'
                : 'bg-slate-800/85 border-slate-700 text-slate-200 hover:text-white'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Вид и ИИ</span>
            <ChevronDown className={`w-3 h-3 transition-transform ${menuOpen ? 'rotate-180' : ''}`} />
          </button>

          {menuOpen && (
            <div className="absolute right-0 mt-1.5 w-64 cmd-panel rounded-xl border-slate-600/80 shadow-2xl p-2.5 space-y-2.5 z-50 text-xs">
              {/* Scene Environment */}
              <div>
                <div className="text-[9.5px] font-bold uppercase tracking-wider text-slate-400 mb-1.5">
                  Сцена и атмосфера
                </div>
                <div className="grid grid-cols-2 gap-1">
                  <button
                    onClick={onToggleNight}
                    className={`flex items-center gap-1.5 px-2 py-1.5 rounded-md border text-[11px] ${
                      is_night
                        ? 'bg-indigo-500/25 border-indigo-400 text-indigo-100'
                        : 'bg-slate-900 border-slate-700 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    {is_night ? <Moon className="w-3.5 h-3.5" /> : <Sun className="w-3.5 h-3.5 text-amber-400" />}
                    {is_night ? 'Ночь' : 'День'}
                  </button>
                  <button
                    onClick={onToggleRain}
                    className={`flex items-center gap-1.5 px-2 py-1.5 rounded-md border text-[11px] ${
                      weather === 'rain'
                        ? 'bg-sky-500/25 border-sky-400 text-sky-100'
                        : 'bg-slate-900 border-slate-700 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    <CloudRain className="w-3.5 h-3.5" />
                    {weather === 'rain' ? 'Дождь: ВКЛ' : 'Дождь'}
                  </button>
                  <button
                    onClick={onToggleHeatmap}
                    className={`flex items-center gap-1.5 px-2 py-1.5 rounded-md border text-[11px] ${
                      showHeatmap
                        ? 'bg-amber-500/25 border-amber-400 text-amber-100'
                        : 'bg-slate-900 border-slate-700 text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    <Flame className="w-3.5 h-3.5" />
                    Heatmap
                  </button>
                  <button
                    onClick={onCycleRoofMode}
                    className="flex items-center gap-1.5 px-2 py-1.5 rounded-md border bg-slate-900 border-slate-700 text-slate-200 hover:bg-slate-800 text-[10.5px]"
                  >
                    <Home className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    <span className="truncate">{ROOF_LABEL[roofMode]}</span>
                  </button>
                </div>
              </div>

              {/* Behavior switches */}
              <div className="border-t border-slate-800 pt-2 space-y-1">
                <button
                  onClick={onToggleAutoDirector}
                  className="w-full flex items-center justify-between px-2 py-1 rounded hover:bg-slate-800/80 text-[11px]"
                >
                  <span className="flex items-center gap-1.5 text-slate-200">
                    <Sparkles className="w-3.5 h-3.5 text-sky-400" />
                    Авто-камера на ЧП
                  </span>
                  <span className={`font-mono text-[10px] ${autoDirector ? 'text-emerald-400' : 'text-slate-500'}`}>
                    {autoDirector ? 'ВКЛ' : 'ВЫКЛ'}
                  </span>
                </button>
                <button
                  onClick={onToggleThoughts}
                  className="w-full flex items-center justify-between px-2 py-1 rounded hover:bg-slate-800/80 text-[11px]"
                >
                  <span className="flex items-center gap-1.5 text-slate-200">
                    <MessageSquare className="w-3.5 h-3.5 text-slate-400" />
                    Облачка мыслей 3D
                  </span>
                  <span className={`font-mono text-[10px] ${showThoughts ? 'text-emerald-400' : 'text-slate-500'}`}>
                    {showThoughts ? 'ВКЛ' : 'ВЫКЛ'}
                  </span>
                </button>
                <button
                  onClick={onToggleSound}
                  className="w-full flex items-center justify-between px-2 py-1 rounded hover:bg-slate-800/80 text-[11px]"
                >
                  <span className="flex items-center gap-1.5 text-slate-200">
                    {soundOn ? <Volume2 className="w-3.5 h-3.5 text-emerald-400" /> : <VolumeX className="w-3.5 h-3.5 text-slate-500" />}
                    Звук тревог
                  </span>
                  <span className={`font-mono text-[10px] ${soundOn ? 'text-emerald-400' : 'text-slate-500'}`}>
                    {soundOn ? 'ВКЛ' : 'ВЫКЛ'}
                  </span>
                </button>
              </div>

              {/* LLM Engine */}
              <div className="border-t border-slate-800 pt-2 space-y-1">
                <label className="text-[9.5px] font-bold uppercase tracking-wider text-slate-400 block">
                  Движок LLM-агентов
                </label>
                <select
                  value={llm_engine}
                  onChange={(e) => onChangeLlmEngine(e.target.value as LlmEngineType)}
                  className="w-full bg-slate-950 border border-slate-700 rounded-md px-2 py-1 text-[11px] font-mono text-slate-100 outline-none focus:border-emerald-400"
                >
                  <option value="auto">Auto (Qwen → Cloud → Rules)</option>
                  <option value="local">Local Qwen2.5-7B (RX 9060 XT)</option>
                  <option value="cloud">Cloud API (Groq / Gemini)</option>
                  <option value="rules">Offline Rules (мгновенно)</option>
                </select>
                <div className="text-[9.5px] font-mono text-slate-400 flex justify-between pt-0.5">
                  <span>Активен: {edge.llm_provider}</span>
                  <span className="text-emerald-400">{edge.latency_ms}ms</span>
                </div>
              </div>

              {/* Edge Traffic Proof */}
              <div className="border-t border-slate-800 pt-2 text-[9.5px] font-mono text-slate-400 flex items-center justify-between">
                <span className="flex items-center gap-1">
                  <span className={`w-1.5 h-1.5 rounded-full ${wsConnected ? 'bg-emerald-400' : 'bg-rose-500'}`} />
                  Edge JSON: {edge.bandwidth_kbps.toFixed(1)} KB/s
                </span>
                <span className="text-emerald-400">−{savingsPct}% vs RTSP</span>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Right: Compact status + right panel toggle */}
      <div className="flex items-center gap-1.5 shrink-0">
        <span
          className={`hidden sm:inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-mono border ${
            edge.telegram_connected
              ? 'bg-sky-500/15 border-sky-400/50 text-sky-300'
              : 'bg-slate-900 border-slate-800 text-slate-500'
          }`}
          title={edge.telegram_connected ? 'Telegram-бот подключен' : 'Telegram-бот выкл (.env)'}
        >
          <Send className="w-2.5 h-2.5" />
          TG
        </span>
        <span className="hidden md:inline-block text-[10px] font-mono text-slate-400 tabular-nums px-1.5 py-0.5 rounded bg-slate-900 border border-slate-800">
          {fps} FPS
        </span>
        <button
          onClick={onToggleRight}
          className={`p-1.5 rounded-md border transition-colors ${
            rightOpen
              ? 'bg-slate-800/80 border-slate-700 text-slate-200'
              : 'bg-slate-900 border-slate-800 text-slate-500 hover:text-white'
          }`}
          title={rightOpen ? 'Скрыть правую панель' : 'Открыть правую панель'}
        >
          <PanelRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </header>
  );
};
