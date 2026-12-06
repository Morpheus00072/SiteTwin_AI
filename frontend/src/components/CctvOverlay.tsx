import React, { useEffect, useState } from 'react';
import { ArrowLeft, LayoutGrid, RotateCcw } from 'lucide-react';
import { CameraId, CCTV_CAMERAS } from '../types/contract';

interface CctvOverlayProps {
  cameraId: CameraId;
  shiftTime: string;
  onSelectCamera: (id: CameraId) => void;
  onOpenQuad: () => void;
  onResetPtz: () => void;
  onExit: () => void;
}

export const CctvOverlay: React.FC<CctvOverlayProps> = ({
  cameraId,
  shiftTime,
  onSelectCamera,
  onOpenQuad,
  onResetPtz,
  onExit,
}) => {
  const [sec, setSec] = useState(12);
  const info = CCTV_CAMERAS.find((c) => c.id === cameraId) ?? CCTV_CAMERAS[0];

  useEffect(() => {
    const id = setInterval(() => setSec((s) => (s + 1) % 60), 1000);
    return () => clearInterval(id);
  }, []);

  return (
    <div className="absolute inset-0 pointer-events-none z-10 cctv-scanlines">
      {/* Corner reticle brackets */}
      <div className="absolute top-11 left-3 w-6 h-6 border-t-2 border-l-2 border-emerald-400/75" />
      <div className="absolute top-11 right-3 w-6 h-6 border-t-2 border-r-2 border-emerald-400/75" />
      <div className="absolute bottom-20 left-3 w-6 h-6 border-b-2 border-l-2 border-emerald-400/75" />
      <div className="absolute bottom-20 right-3 w-6 h-6 border-b-2 border-r-2 border-emerald-400/75" />

      {/* Center subtle crosshair */}
      <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-5 h-5 opacity-30">
        <div className="absolute top-1/2 left-0 right-0 h-px bg-emerald-300" />
        <div className="absolute left-1/2 top-0 bottom-0 w-px bg-emerald-300" />
      </div>

      {/* Top HUD Bar */}
      <div className="absolute top-14 left-5 flex items-center gap-2.5 font-mono text-[11px] bg-black/72 px-2.5 py-1 rounded border border-slate-700">
        <span className="inline-flex items-center gap-1.5 text-rose-400 font-bold">
          <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
          REC
        </span>
        <span className="text-white font-bold">{info.code}</span>
        <span className="text-emerald-300 font-semibold">{info.label}</span>
        <span className="text-slate-300 tabular-nums hidden sm:inline">
          {shiftTime}:{String(sec).padStart(2, '0')}
        </span>
        <span className="text-slate-400 text-[9.5px] hidden lg:inline">
          • PTZ: тяните мышкой
        </span>
      </div>

      {/* Top-right quick controls */}
      <div className="pointer-events-auto absolute top-14 right-5 flex items-center gap-1.5">
        <button
          onClick={onResetPtz}
          className="px-2 py-1 rounded bg-slate-900/90 hover:bg-slate-800 border border-slate-600 text-[10.5px] text-slate-200 inline-flex items-center gap-1"
          title="Центрировать поворот камеры (PTZ)"
        >
          <RotateCcw className="w-3 h-3" />
          Центр
        </button>
        <button
          onClick={onOpenQuad}
          className="px-2 py-1 rounded bg-slate-900/90 hover:bg-slate-800 border border-slate-600 text-[10.5px] text-emerald-200 inline-flex items-center gap-1"
        >
          <LayoutGrid className="w-3 h-3" />
          2×2
        </button>
        <button
          onClick={onExit}
          className="px-2 py-1 rounded bg-slate-900/90 hover:bg-slate-800 border border-slate-600 text-[10.5px] font-medium text-white inline-flex items-center gap-1"
        >
          <ArrowLeft className="w-3 h-3" />
          Свободный 3D
        </button>
      </div>

      {/* Quick switch chips along bottom-right of HUD */}
      <div className="pointer-events-auto absolute bottom-[86px] right-5 flex items-center gap-1">
        {CCTV_CAMERAS.map((c) => (
          <button
            key={c.id}
            onClick={() => onSelectCamera(c.id)}
            className={`px-2 py-0.5 rounded font-mono text-[9.5px] border ${
              c.id === cameraId
                ? 'bg-emerald-500/30 border-emerald-400 text-white font-bold'
                : 'bg-black/65 border-slate-700 text-slate-300 hover:text-white'
            }`}
          >
            {c.code}
          </button>
        ))}
      </div>
    </div>
  );
};
