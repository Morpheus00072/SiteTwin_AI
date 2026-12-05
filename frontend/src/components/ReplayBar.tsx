import React, { useEffect, useRef, useState } from 'react';
import { ChevronUp, FileText, History, Keyboard, Pause, Play, Radio } from 'lucide-react';
import { WorldSnapshot } from '../types/contract';

interface ReplayBarProps {
  replayFrames: WorldSnapshot[];
  replayIndex: number | null;
  replayPlaying: boolean;
  liveTime: string;
  onScrub: (index: number) => void;
  onReturnLive: () => void;
  onToggleReplayPlay: () => void;
  onOpenReport: () => void;
  onHotkey: (num: 1 | 2 | 3 | 4 | 5 | 6) => void;
}

const HOTKEYS: Array<{ key: 1 | 2 | 3 | 4 | 5 | 6; label: string }> = [
  { key: 1, label: 'Сцена 1: Затор КПП' },
  { key: 2, label: 'Сцена 2: Камера / CV' },
  { key: 3, label: 'Вкл / Выкл SiteTwin AI' },
  { key: 4, label: 'Проверка по ТБ' },
  { key: 5, label: 'Ночь + кража со склада' },
  { key: 6, label: 'Сетка 4 камер (2×2)' },
];

/** Single-row minimal Replay bar with compact upward Hotkeys dropdown */
export const ReplayBar: React.FC<ReplayBarProps> = ({
  replayFrames,
  replayIndex,
  replayPlaying,
  liveTime,
  onScrub,
  onReturnLive,
  onToggleReplayPlay,
  onOpenReport,
  onHotkey,
}) => {
  const [hkOpen, setHkOpen] = useState(false);
  const popRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!hkOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) setHkOpen(false);
    };
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, [hkOpen]);

  const isReplay = replayIndex !== null;
  const maxIdx = Math.max(0, replayFrames.length - 1);
  const currentIdx = isReplay ? Math.min(replayIndex, maxIdx) : maxIdx;
  const shownTime = isReplay ? replayFrames[currentIdx]?.time ?? liveTime : liveTime;

  return (
    <div className="absolute left-3 right-3 bottom-2.5 cmd-panel rounded-lg px-2.5 py-1.5 z-20 flex items-center gap-2 shadow-xl">
      {isReplay ? (
        <button
          onClick={onReturnLive}
          className="flex items-center gap-1 px-2 py-1 rounded bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/70 text-amber-200 text-[10px] font-mono font-bold shrink-0"
        >
          <History className="w-3 h-3" />
          {shownTime} • В LIVE
        </button>
      ) : (
        <span className="flex items-center gap-1 px-2 py-1 rounded bg-emerald-500/15 border border-emerald-500/50 text-emerald-300 text-[10px] font-mono font-bold shrink-0">
          <Radio className="w-3 h-3 animate-pulse" />
          LIVE {liveTime}
        </span>
      )}

      <button
        onClick={onToggleReplayPlay}
        className="w-6 h-6 rounded bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 flex items-center justify-center shrink-0"
        title="Воспроизвести / пауза Replay"
      >
        {isReplay && replayPlaying ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
      </button>

      <input
        type="range"
        min={0}
        max={maxIdx}
        step={1}
        value={currentIdx}
        onChange={(e) => onScrub(parseInt(e.target.value, 10))}
        className="sc-range flex-1"
        title="Перемотка смены (Replay)"
      />

      {/* Compact upward dropdown for Hotkeys 1–6 */}
      <div ref={popRef} className="relative shrink-0">
        <button
          onClick={() => setHkOpen((v) => !v)}
          className="flex items-center gap-1 px-2 py-1 rounded bg-slate-800/90 hover:bg-slate-700 border border-slate-700 text-[10.5px] text-slate-200"
          title="Пульт защиты (клавиши 1–6)"
        >
          <Keyboard className="w-3 h-3 text-emerald-400" />
          <span className="hidden md:inline">1–6</span>
          <ChevronUp className={`w-3 h-3 transition-transform ${hkOpen ? 'rotate-180' : ''}`} />
        </button>
        {hkOpen && (
          <div className="absolute bottom-full right-0 mb-1.5 w-52 cmd-panel rounded-lg border-slate-600 shadow-2xl p-1.5 space-y-0.5 z-40">
            <div className="px-2 py-0.5 text-[9px] font-mono uppercase text-slate-400">
              Пульт защиты (клавиши)
            </div>
            {HOTKEYS.map((h) => (
              <button
                key={h.key}
                onClick={() => {
                  onHotkey(h.key);
                  setHkOpen(false);
                }}
                className="w-full flex items-center gap-2 px-2 py-1 rounded hover:bg-slate-800 text-[10.5px] text-slate-200 text-left"
              >
                <kbd className="font-mono text-[9px] px-1 rounded bg-slate-900 border border-slate-700 text-emerald-300">
                  {h.key}
                </kbd>
                <span>{h.label}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      <button
        onClick={onOpenReport}
        className="flex items-center gap-1 px-2.5 py-1 rounded-md bg-emerald-600/85 hover:bg-emerald-500 text-white text-[10.5px] font-semibold shrink-0"
      >
        <FileText className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">Отчет</span>
      </button>
    </div>
  );
};
