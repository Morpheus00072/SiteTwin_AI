import React from 'react';
import { Cpu, ScanLine } from 'lucide-react';
import { CvEvent, CvFrame, CvTimeline, WorldSnapshot } from '../types/contract';
import { CvPlayer } from './CvPlayer';

interface LeftPanelProps {
  snapshot: WorldSnapshot;
  cvTimeline: CvTimeline | null;
  cvVideoUrl: string | null;
  onOpenScanner: () => void;
  onTriggerLlmNow: () => void;
  onCvFrameSync: (frame: CvFrame, invoicePallets: number) => void;
  onCvEventCrossed: (ev: CvEvent, frameJpeg?: string) => void;
  onCvUploaded: () => void;
}

/** Slim side panel: only the live AI journal (simulation) or the CV player (camera mode). */
export const LeftPanel: React.FC<LeftPanelProps> = ({
  snapshot,
  cvTimeline,
  cvVideoUrl,
  onOpenScanner,
  onTriggerLlmNow,
  onCvFrameSync,
  onCvEventCrossed,
  onCvUploaded,
}) => {
  return (
    <aside className="w-[265px] xl:w-[280px] shrink-0 cmd-panel border-y-0 border-l-0 flex flex-col h-full overflow-hidden z-10">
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
            <div className="cmd-card rounded-lg px-2.5 py-2 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-[9px] uppercase tracking-wider text-slate-400 flex items-center gap-1">
                  <Cpu className="w-3 h-3 text-emerald-400" />
                  Мозг бригады
                </div>
                <div className="text-[10.5px] font-mono text-emerald-300 font-semibold truncate">
                  {snapshot.edge.llm_provider} • {snapshot.edge.latency_ms}ms
                </div>
              </div>
              <button
                onClick={onTriggerLlmNow}
                className={`px-2 py-1 rounded text-[9.5px] font-semibold border shrink-0 ${
                  snapshot.edge.llm_busy
                    ? 'bg-amber-500/20 border-amber-400 text-amber-200 animate-pulse'
                    : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-200'
                }`}
              >
                {snapshot.edge.llm_busy ? '…' : 'Тик LLM'}
              </button>
            </div>

            <div className="text-[9px] font-bold uppercase tracking-wider text-slate-400 px-1">
              Журнал решений ИИ
            </div>
            <div className="space-y-1">
              {snapshot.agent_logs.slice(0, 12).map((log) => (
                <div
                  key={log.id}
                  className="rounded p-1.5 bg-slate-950/75 border border-slate-800 border-l-2 border-l-emerald-500/60 text-[9.5px] space-y-0.5"
                >
                  <div className="flex justify-between font-mono text-[8.5px]">
                    <span className="font-bold text-slate-200">{log.worker}</span>
                    <span className="text-slate-500">{log.time}</span>
                  </div>
                  <p className="text-slate-300 leading-snug">{log.text}</p>
                  <div className="text-[8.5px] font-mono text-emerald-400/70 truncate">{log.provider}</div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>
    </aside>
  );
};
