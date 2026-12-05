import React, { useEffect, useRef } from 'react';
import { Maximize2, X } from 'lucide-react';
import { AlertItem, CameraId, CCTV_CAMERAS } from '../types/contract';

interface QuadViewOverlayProps {
  shiftTime: string;
  alerts: AlertItem[];
  onRegisterCanvases: (targets: Partial<Record<CameraId, HTMLCanvasElement | null>> | null) => void;
  onSelectCamera: (camId: CameraId) => void;
  onClose: () => void;
}

/**
 * 2x2 Security NVR Monitor displaying all 4 fixed IP cameras simultaneously.
 * Thumbnails are rendered round-robin (~2 FPS per cell) from the single WebGL context
 * so Intel Iris keeps smooth frame times with zero extra VRAM.
 */
export const QuadViewOverlay: React.FC<QuadViewOverlayProps> = ({
  shiftTime,
  alerts,
  onRegisterCanvases,
  onSelectCamera,
  onClose,
}) => {
  const c1 = useRef<HTMLCanvasElement | null>(null);
  const c2 = useRef<HTMLCanvasElement | null>(null);
  const c3 = useRef<HTMLCanvasElement | null>(null);
  const c4 = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    onRegisterCanvases({
      cam1: c1.current,
      cam2: c2.current,
      cam3: c3.current,
      cam4: c4.current,
    });
    return () => onRegisterCanvases(null);
  }, [onRegisterCanvases]);

  const refMap: Record<CameraId, React.RefObject<HTMLCanvasElement>> = {
    cam1: c1,
    cam2: c2,
    cam3: c3,
    cam4: c4,
  };

  return (
    <div className="absolute inset-0 z-[25] bg-[#060911]/95 flex flex-col p-2.5 gap-2">
      {/* NVR Top Bar */}
      <div className="flex items-center justify-between px-2 py-1 rounded-md bg-slate-900 border border-slate-700/80">
        <div className="flex items-center gap-2 font-mono text-xs">
          <span className="inline-flex items-center gap-1.5 text-rose-400 font-bold">
            <span className="w-2 h-2 rounded-full bg-rose-500 animate-ping" />
            NVR LIVE 2×2
          </span>
          <span className="text-slate-300">Пост охраны • 4 IP-камеры • {shiftTime}</span>
          <span className="text-[10px] text-slate-500 hidden md:inline">
            (клик по камере — развернуть)
          </span>
        </div>
        <button
          onClick={onClose}
          className="flex items-center gap-1 px-2 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-[11px] text-slate-200"
        >
          <X className="w-3.5 h-3.5" />
          Закрыть сетку
        </button>
      </div>

      {/* 2x2 Camera Grid */}
      <div className="flex-1 grid grid-cols-2 grid-rows-2 gap-2 min-h-0">
        {CCTV_CAMERAS.map((cam) => {
          const camAlerts = alerts.filter((a) => !a.resolved && a.camera_id === cam.id);
          const hasCrit = camAlerts.some((a) => a.severity === 'critical' || a.severity === 'high');
          return (
            <button
              key={cam.id}
              onClick={() => onSelectCamera(cam.id)}
              className={`group relative rounded-lg overflow-hidden bg-slate-950 border-2 text-left transition-all ${
                hasCrit
                  ? 'border-rose-500 shadow-[0_0_16px_rgba(239,68,68,0.35)]'
                  : 'border-slate-700/80 hover:border-emerald-400/80'
              }`}
            >
              <canvas
                ref={refMap[cam.id]}
                width={384}
                height={240}
                className="w-full h-full object-cover block"
              />
              <div className="absolute inset-0 cctv-scanlines pointer-events-none" />

              {/* Top-left camera label */}
              <div className="absolute top-1.5 left-2 flex items-center gap-1.5 px-2 py-0.5 rounded bg-black/75 border border-slate-700/80 font-mono text-[10px]">
                <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
                <span className="text-white font-bold">{cam.code}</span>
                <span className="text-emerald-300">{cam.label}</span>
              </div>

              {/* Active alert pill */}
              {camAlerts.length > 0 && (
                <div
                  className={`absolute top-1.5 right-2 px-1.5 py-0.5 rounded font-mono text-[9.5px] font-bold ${
                    hasCrit
                      ? 'bg-rose-600 text-white animate-pulse'
                      : 'bg-amber-500/90 text-slate-950'
                  }`}
                >
                  ⚠ {camAlerts[0].title}
                </div>
              )}

              {/* Bottom hint */}
              <div className="absolute bottom-1.5 left-2 right-2 flex items-center justify-between text-[9.5px] font-mono text-slate-300">
                <span className="px-1.5 py-0.5 rounded bg-black/65">{cam.zoneHint}</span>
                <span className="opacity-0 group-hover:opacity-100 transition-opacity inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-emerald-600 text-white">
                  <Maximize2 className="w-2.5 h-2.5" />
                  Открыть
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
};
