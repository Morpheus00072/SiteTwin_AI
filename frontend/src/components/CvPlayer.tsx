import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play, RotateCcw, Send, Upload, Video } from 'lucide-react';
import { CvEvent, CvFrame, CvTimeline } from '../types/contract';
import { formatKgs, formatSec } from '../utils/format';

interface CvPlayerProps {
  timeline: CvTimeline | null;
  videoUrl: string | null;
  active: boolean;
  tgEventsEnabled: boolean;
  onFrameSync: (frame: CvFrame, invoicePallets: number) => void;
  onEventCrossed: (ev: CvEvent, frameJpeg?: string) => void;
  onUploaded: () => void;
}

function findFrameAtTime(frames: CvFrame[], t: number): CvFrame {
  let lo = 0;
  let hi = frames.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (frames[mid].t <= t) lo = mid;
    else hi = mid - 1;
  }
  return frames[lo];
}

export const CvPlayer: React.FC<CvPlayerProps> = ({
  timeline,
  videoUrl,
  active,
  tgEventsEnabled,
  onFrameSync,
  onEventCrossed,
  onUploaded,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [playing, setPlaying] = useState(true);
  const [curTime, setCurTime] = useState(0);
  const [uploading, setUploading] = useState(false);

  const curTimeRef = useRef(0);
  const playingRef = useRef(true);
  const firedEventsRef = useRef<Set<string>>(new Set());
  const lastFrameTsRef = useRef(performance.now());
  playingRef.current = playing;

  const duration = timeline?.duration_sec ?? 50;

  /** Capture current video or preview canvas frame as JPEG for Telegram push! */
  const snapCurrentFrameJpeg = (): string | undefined => {
    try {
      if (videoUrl && videoRef.current && videoRef.current.videoWidth > 0) {
        const tmp = document.createElement('canvas');
        tmp.width = Math.min(640, videoRef.current.videoWidth);
        tmp.height = Math.round(tmp.width * (videoRef.current.videoHeight / videoRef.current.videoWidth));
        const ctx = tmp.getContext('2d');
        if (ctx) {
          ctx.drawImage(videoRef.current, 0, 0, tmp.width, tmp.height);
          return tmp.toDataURL('image/jpeg', 0.78);
        }
      } else if (canvasRef.current) {
        return canvasRef.current.toDataURL('image/jpeg', 0.8);
      }
    } catch {
      return undefined;
    }
    return undefined;
  };

  const drawMockCanvas = (tl: CvTimeline, frame: CvFrame) => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    const w = c.width;
    const h = c.height;

    ctx.fillStyle = '#1b222e';
    ctx.fillRect(0, 0, w, h);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.08)';
    ctx.lineWidth = 1;
    for (let x = 0; x < w; x += 28) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke(); }
    for (let y = 0; y < h; y += 28) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }

    const kppX = tl.kpp_line[0][0] * w;
    ctx.fillStyle = frame.theft_alarm ? 'rgba(239, 68, 68, 0.24)' : 'rgba(15, 23, 42, 0.45)';
    ctx.fillRect(kppX, 0, w - kppX, h);

    const zoneStyle: Record<string, { stroke: string; fill: string; label: string }> = {
      warehouse_1: { stroke: '#f59e0b', fill: 'rgba(245,158,11,0.10)', label: 'СКЛАД №1 (books)' },
      warehouse_2: { stroke: '#38bdf8', fill: 'rgba(56,189,248,0.10)', label: 'СКЛАД №2 (bottles)' },
      site_work: { stroke: '#10b981', fill: 'rgba(16,185,129,0.10)', label: 'ЗОНА РАБОТ' },
    };
    for (const [zName, pts] of Object.entries(tl.zones)) {
      const st = zoneStyle[zName] || { stroke: '#94a3b8', fill: 'rgba(148,163,184,0.08)', label: zName };
      ctx.beginPath();
      pts.forEach(([px, py], i) => (i === 0 ? ctx.moveTo(px * w, py * h) : ctx.lineTo(px * w, py * h)));
      ctx.closePath();
      ctx.fillStyle = st.fill; ctx.fill();
      ctx.strokeStyle = st.stroke; ctx.lineWidth = 1.5; ctx.setLineDash([5, 3]); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = st.stroke; ctx.font = 'bold 9px monospace';
      ctx.fillText(st.label, pts[0][0] * w + 4, pts[0][1] * h + 11);
    }

    ctx.beginPath();
    ctx.moveTo(tl.kpp_line[0][0] * w, tl.kpp_line[0][1] * h);
    ctx.lineTo(tl.kpp_line[1][0] * w, tl.kpp_line[1][1] * h);
    ctx.strokeStyle = frame.theft_alarm ? '#ff3b3b' : '#ef4444';
    ctx.lineWidth = frame.theft_alarm ? 3.5 : 2.5;
    ctx.stroke();
    ctx.fillStyle = '#fca5a5'; ctx.font = 'bold 9px monospace';
    ctx.fillText('КПП / ДВЕРЬ', kppX - 28, tl.kpp_line[0][1] * h - 6);

    for (const b of frame.boxes) {
      const [nx, ny, nw, nh] = b.box;
      const x = nx * w, y = ny * h, bw = nw * w, bh = nh * h;
      if (b.role === 'pallet') {
        ctx.fillStyle = b.stolen ? '#991b1b' : '#475569';
        ctx.fillRect(x + 2, y + 2, bw - 4, bh - 4);
        ctx.fillStyle = b.id === 10 ? '#f97316' : b.id === 11 ? '#0ea5e9' : '#eab308';
        ctx.fillRect(x + 4, y + 4, bw - 8, bh - 10);
        const col = b.stolen ? '#ef4444' : '#10b981';
        ctx.strokeStyle = col; ctx.lineWidth = 1.6; ctx.strokeRect(x, y, bw, bh);
        ctx.fillStyle = col; ctx.font = 'bold 8.5px monospace';
        ctx.fillText(`book→ПАЛ #${b.id ?? ''} ${b.conf.toFixed(2)}`, x, Math.max(10, y - 3));
      } else if (b.role === 'rebar') {
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath(); ctx.roundRect(x + 4, y + 3, bw - 8, bh - 6, 4); ctx.fill();
        ctx.strokeStyle = '#7dd3fc'; ctx.lineWidth = 1.4; ctx.strokeRect(x, y, bw, bh);
        ctx.fillStyle = '#bae6fd'; ctx.font = 'bold 8px monospace';
        ctx.fillText(`bottle ${b.conf.toFixed(2)}`, x, Math.max(10, y - 2));
      } else if (b.role === 'worker') {
        const cx = x + bw / 2, cy = y + bh / 2;
        ctx.fillStyle = '#334155'; ctx.beginPath(); ctx.ellipse(cx, cy + 4, bw * 0.42, bh * 0.34, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#f97316'; ctx.beginPath(); ctx.ellipse(cx, cy, bw * 0.38, bh * 0.2, 0, 0, Math.PI * 2); ctx.fill();
        if (frame.head_pt) {
          const hx = frame.head_pt[0] * w, hy = frame.head_pt[1] * h;
          ctx.strokeStyle = '#38bdf8'; ctx.lineWidth = 1.3;
          ctx.beginPath(); ctx.moveTo(cx - bw * 0.28, cy + 2); ctx.lineTo(hx, hy); ctx.lineTo(cx + bw * 0.28, cy + 2); ctx.stroke();
          ctx.fillStyle = b.helmet ? '#84cc16' : '#d6a47e';
          ctx.beginPath(); ctx.arc(hx, hy, 8, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = '#facc15';
          for (const [dx, dy] of [[0, 1], [-3, -1], [3, -1], [-5, 1], [5, 1]]) ctx.fillRect(hx + dx - 1, hy + dy - 1, 2, 2);
          ctx.strokeStyle = b.helmet ? '#10b981' : '#ef4444'; ctx.lineWidth = 2;
          ctx.beginPath(); ctx.arc(hx, hy, 13, 0, Math.PI * 2); ctx.stroke();
        }
        const pc = b.helmet ? '#10b981' : '#ef4444';
        ctx.strokeStyle = pc; ctx.lineWidth = 1.8; ctx.strokeRect(x, y, bw, bh);
        ctx.fillStyle = pc; ctx.font = 'bold 8.5px monospace';
        ctx.fillText(`person | КАСКА:${b.helmet ? 'OK' : 'НЕТ!'} (${Math.round((b.hsv_ratio ?? 0) * 100)}%)`, Math.max(4, x - 18), Math.max(24, y - 3));
      } else if (b.role === 'phone') {
        ctx.fillStyle = '#38bdf8'; ctx.fillRect(x + 2, y + 2, bw - 4, bh - 4);
        ctx.strokeStyle = '#f59e0b'; ctx.lineWidth = 1.8; ctx.strokeRect(x, y, bw, bh);
        ctx.fillStyle = '#fbbf24'; ctx.font = 'bold 8px monospace';
        ctx.fillText(`phone! ${b.conf.toFixed(2)}`, x - 4, y - 2);
      }
    }

    ctx.fillStyle = 'rgba(10, 14, 22, 0.86)';
    ctx.fillRect(0, 0, w, 19);
    ctx.fillStyle = frame.theft_alarm ? '#f87171' : '#34d399';
    ctx.font = 'bold 9px monospace';
    ctx.fillText(`● CAM-LAB | yolo11m+pose | t=${frame.t.toFixed(1)}s | ПАЛ:${frame.pallets}/${tl.invoice.pallets} | КАСКА:${frame.helmet ? 'OK' : 'ALERT'}`, 6, 13);
  };

  useEffect(() => {
    if (!active || !timeline || timeline.frames.length === 0) return;
    let raf = 0;
    lastFrameTsRef.current = performance.now();

    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(0.1, (now - lastFrameTsRef.current) / 1000);
      lastFrameTsRef.current = now;

      let t = curTimeRef.current;
      if (videoUrl && videoRef.current) {
        t = videoRef.current.currentTime;
        curTimeRef.current = t;
      } else if (playingRef.current) {
        t += dt;
        if (t >= timeline.duration_sec) {
          t = 0;
          firedEventsRef.current.clear();
        }
        curTimeRef.current = t;
      }

      const frame = findFrameAtTime(timeline.frames, t);
      onFrameSync(frame, timeline.invoice.pallets);
      if (!videoUrl) drawMockCanvas(timeline, frame);

      for (const ev of timeline.events) {
        if (t >= ev.t && t <= ev.t + 1.0 && !firedEventsRef.current.has(ev.id)) {
          firedEventsRef.current.add(ev.id);
          const jpg = (ev.severity === 'high' || ev.severity === 'critical') ? snapCurrentFrameJpeg() : undefined;
          onEventCrossed(ev, jpg);
        }
      }

      setCurTime((prev) => (Math.abs(prev - t) >= 0.1 ? t : prev));
    };

    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [active, timeline, videoUrl, onFrameSync, onEventCrossed]);

  const togglePlay = () => {
    if (videoUrl && videoRef.current) {
      if (videoRef.current.paused) { videoRef.current.play().catch(() => {}); setPlaying(true); }
      else { videoRef.current.pause(); setPlaying(false); }
    } else {
      setPlaying((p) => !p);
    }
  };

  const seek = (sec: number) => {
    const clamped = Math.max(0, Math.min(duration, sec));
    curTimeRef.current = clamped;
    setCurTime(clamped);
    if (videoUrl && videoRef.current) videoRef.current.currentTime = clamped;
    if (timeline) {
      for (const ev of timeline.events) {
        if (ev.t > clamped) firedEventsRef.current.delete(ev.id);
      }
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      if (file.name.endsWith('.json')) fd.append('timeline', file);
      else fd.append('video', file);
      await fetch('/api/cv/upload', { method: 'POST', body: fd });
      onUploaded();
    } finally {
      setUploading(false);
      e.target.value = '';
    }
  };

  const currentFrame = timeline ? findFrameAtTime(timeline.frames, curTime) : null;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-between gap-1 px-2 py-1 rounded bg-amber-500/10 border border-amber-500/40 text-[10px]">
        <span className="text-amber-300 font-semibold flex items-center gap-1 truncate">
          <Video className="w-3 h-3 shrink-0" />
          {videoUrl ? 'Xiaomi Mi 12T • YOLO11m' : 'Лабораторный макет (CV)'}
        </span>
        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={uploading}
          className="text-[9.5px] px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-600 flex items-center gap-1 shrink-0"
        >
          <Upload className="w-2.5 h-2.5" />
          {uploading ? '…' : 'MP4/JSON'}
        </button>
        <input ref={fileInputRef} type="file" accept=".mp4,.webm,.json" className="hidden" onChange={handleUpload} />
      </div>

      <div className="relative rounded-lg overflow-hidden border border-slate-700 bg-slate-950 aspect-[16/10]">
        {videoUrl ? (
          <video ref={videoRef} src={videoUrl} autoPlay loop muted playsInline crossOrigin="anonymous" className="w-full h-full object-cover" />
        ) : (
          <canvas ref={canvasRef} width={384} height={240} className="w-full h-full block" />
        )}
        <div className="absolute bottom-1 right-1.5 text-[8.5px] font-mono px-1.5 py-0.5 rounded bg-slate-950/80 text-slate-300 border border-slate-800 inline-flex items-center gap-1">
          <Send className={`w-2.5 h-2.5 ${tgEventsEnabled ? 'text-sky-400' : 'text-slate-600'}`} />
          {tgEventsEnabled ? 'TG-пуши ВКЛ' : 'TG-пуши ВЫКЛ'}
        </div>
      </div>

      <div className="cmd-card rounded-lg p-2 space-y-1.5">
        <div className="flex items-center gap-2">
          <button
            onClick={togglePlay}
            className="w-6 h-6 rounded bg-emerald-500/20 border border-emerald-500/50 text-emerald-300 flex items-center justify-center"
          >
            {playing ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
          </button>
          <input
            type="range"
            min={0}
            max={duration}
            step={0.1}
            value={curTime}
            onChange={(e) => seek(parseFloat(e.target.value))}
            className="sc-range flex-1"
          />
          <span className="text-[10px] font-mono text-slate-300 tabular-nums shrink-0">
            {formatSec(curTime)}/{formatSec(duration)}
          </span>
          <button onClick={() => seek(0)} className="p-1 text-slate-400 hover:text-white" title="Сначала">
            <RotateCcw className="w-3 h-3" />
          </button>
        </div>

        {timeline && (
          <div className="grid grid-cols-4 gap-1">
            {timeline.events.map((ev) => (
              <button
                key={ev.id}
                onClick={() => seek(Math.max(0, ev.t - 0.6))}
                className={`text-[9px] font-mono px-1 py-0.5 rounded border truncate ${
                  curTime >= ev.t
                    ? ev.severity === 'critical'
                      ? 'bg-rose-600/30 border-rose-500 text-rose-200'
                      : ev.severity === 'high'
                      ? 'bg-amber-500/25 border-amber-400 text-amber-200'
                      : 'bg-emerald-500/20 border-emerald-500/60 text-emerald-200'
                    : 'bg-slate-900 border-slate-700 text-slate-400 hover:text-white'
                }`}
                title={`${ev.title} (${ev.t}s)`}
              >
                {Math.round(ev.t)}s {ev.id}
              </button>
            ))}
          </div>
        )}
      </div>

      {currentFrame && timeline && (
        <div className="cmd-card rounded-lg p-2 space-y-1.5 text-[11px]">
          <div className="text-[10px] text-emerald-300 font-medium leading-snug">{currentFrame.stage}</div>
          <div className="grid grid-cols-3 gap-1.5 text-center font-mono">
            <div className="bg-slate-900/90 rounded p-1 border border-slate-800">
              <div className="text-[9px] text-slate-400">Паллеты</div>
              <div className="text-xs font-bold text-white tabular-nums">{currentFrame.pallets}/{timeline.invoice.pallets}</div>
            </div>
            <div className="bg-slate-900/90 rounded p-1 border border-slate-800">
              <div className="text-[9px] text-slate-400">Каска HSV</div>
              <div className={`text-xs font-bold ${currentFrame.helmet ? 'text-emerald-400' : 'text-rose-400'}`}>
                {currentFrame.helmet ? 'OK' : 'НЕТ!'}
              </div>
            </div>
            <div className="bg-slate-900/90 rounded p-1 border border-slate-800">
              <div className="text-[9px] text-slate-400">Потери</div>
              <div className="text-[11px] font-bold text-rose-300 tabular-nums">{formatKgs(currentFrame.loss_kgs).replace(' сом', '')}</div>
            </div>
          </div>
        </div>
      )}

      {timeline && (
        <div className="cmd-card rounded-lg p-2">
          <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
            Class Mapping (COCO)
          </div>
          <div className="space-y-1 text-[10px]">
            {timeline.class_mapping.map((row) => (
              <div key={row.coco} className="flex items-center justify-between gap-1 py-0.5 border-b border-slate-800/80 last:border-0">
                <span className="text-slate-300">{row.item}</span>
                <span className="font-mono text-[9px] px-1 rounded bg-slate-800 text-sky-300">{row.coco}</span>
                <span className="text-emerald-300 text-right">{row.role}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
