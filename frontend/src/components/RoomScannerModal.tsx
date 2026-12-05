import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  Circle,
  Loader2,
  PlusSquare,
  RotateCcw,
  ScanLine,
  Smartphone,
  Square,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  RoomSceneConfig,
  SCAN_ROLE_META,
  ScannedObject,
  ScanRoleType,
} from '../types/contract';
import { formatSec } from '../utils/format';

interface RoomScannerModalProps {
  open: boolean;
  onClose: () => void;
  onApplied: (summary: string) => void;
}

type SourceTab = 'webcam' | 'ipcam' | 'file';
type ScanProvider = 'auto' | 'gemini' | 'yolo' | 'demo';

type DragState =
  | { kind: 'draw'; startX: number; startY: number; curX: number; curY: number }
  | { kind: 'move'; id: string; startX: number; startY: number; origBox: [number, number, number, number] }
  | { kind: 'resize'; id: string; startX: number; startY: number; origBox: [number, number, number, number] };

const ROLE_OPTIONS = Object.entries(SCAN_ROLE_META) as Array<
  [ScanRoleType, (typeof SCAN_ROLE_META)[ScanRoleType]]
>;

export const RoomScannerModal: React.FC<RoomScannerModalProps> = ({ open, onClose, onApplied }) => {
  const [tab, setTab] = useState<SourceTab>('webcam');
  const [roomName, setRoomName] = useState('Комната №1 — Макет');
  const [provider, setProvider] = useState<ScanProvider>('auto');

  // Webcam & recording state
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recChunksRef = useRef<Blob[]>([]);
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
  const [selectedDeviceId, setSelectedDeviceId] = useState<string>('');
  const [camActive, setCamActive] = useState(false);
  const [camError, setCamError] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [recSec, setRecSec] = useState(0);
  const [recStatus, setRecStatus] = useState<string | null>(null);

  // Xiaomi IP Webcam state
  const [ipUrl, setIpUrl] = useState('http://127.0.0.1:8080/video');
  const [ipLoading, setIpLoading] = useState(false);
  const [ipLive, setIpLive] = useState(false);

  // Uploaded file video state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const uploadedVideoRef = useRef<HTMLVideoElement | null>(null);
  const [uploadedVideoUrl, setUploadedVideoUrl] = useState<string | null>(null);

  // Captured snapshot & detected objects editor
  const stageRef = useRef<HTMLDivElement | null>(null);
  const [snapshotUrl, setSnapshotUrl] = useState<string | null>(null);
  const [objects, setObjects] = useState<ScannedObject[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [drawMode, setDrawMode] = useState(false);
  const [drag, setDrag] = useState<DragState | null>(null);

  const [scanning, setScanning] = useState(false);
  const [scanMeta, setScanMeta] = useState<{ provider: string; latency: number; note: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const stopWebcam = useCallback(() => {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setCamActive(false);
    setRecording(false);
  }, []);

  // Load previously saved room profile on open
  useEffect(() => {
    if (!open) {
      stopWebcam();
      setIpLive(false);
      return;
    }
    fetch('/api/scanner/config')
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (data?.exists && data.config) {
          const cfg: RoomSceneConfig = data.config;
          setRoomName(cfg.room_name || 'Комната №1 — Макет');
          setObjects(cfg.objects || []);
          if (cfg.snapshot_preview) setSnapshotUrl(cfg.snapshot_preview);
          if (cfg.objects?.[0]) setSelectedId(cfg.objects[0].id);
        }
      })
      .catch(() => {});

    // Enumerate cameras if available
    if (navigator.mediaDevices?.enumerateDevices) {
      navigator.mediaDevices
        .enumerateDevices()
        .then((list) => {
          const vids = list.filter((d) => d.kind === 'videoinput');
          setDevices(vids);
          if (vids[0] && !selectedDeviceId) setSelectedDeviceId(vids[0].deviceId);
        })
        .catch(() => {});
    }
  }, [open, stopWebcam]);

  // Recording timer
  useEffect(() => {
    if (!recording) return;
    const id = window.setInterval(() => setRecSec((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [recording]);

  // Start browser webcam / USB phone camera (DroidCam / Iriun)
  const startWebcam = async (devId?: string) => {
    setCamError(null);
    stopWebcam();
    setSnapshotUrl(null);
    try {
      const targetId = devId ?? selectedDeviceId;
      const stream = await navigator.mediaDevices.getUserMedia({
        video: targetId
          ? { deviceId: { exact: targetId }, width: { ideal: 1280 }, height: { ideal: 720 } }
          : { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: false,
      });
      streamRef.current = stream;
      setCamActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      });
      const list = await navigator.mediaDevices.enumerateDevices();
      setDevices(list.filter((d) => d.kind === 'videoinput'));
    } catch (err) {
      setCamError(
        `Нет доступа к камере (${err instanceof Error ? err.message : 'проверьте разрешения браузера'}). Можно переключиться на «IP Webcam» или загрузить фото/видео.`
      );
    }
  };

  // Capture JPEG frame from <video> element
  const grabVideoFrame = (vid: HTMLVideoElement | null): string | null => {
    if (!vid || vid.videoWidth === 0) return null;
    const maxW = 960;
    const scale = Math.min(1, maxW / vid.videoWidth);
    const c = document.createElement('canvas');
    c.width = Math.round(vid.videoWidth * scale);
    c.height = Math.round(vid.videoHeight * scale);
    const ctx = c.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(vid, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  };

  // Record live room clip straight from browser into cv/raw_cam.webm!
  const toggleRecording = () => {
    if (!streamRef.current) return;
    if (recording && recorderRef.current) {
      recorderRef.current.stop();
      setRecording(false);
      return;
    }
    setRecStatus(null);
    setRecSec(0);
    recChunksRef.current = [];
    const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp9')
      ? 'video/webm;codecs=vp9'
      : 'video/webm';
    const rec = new MediaRecorder(streamRef.current, { mimeType: mime });
    rec.ondataavailable = (ev) => {
      if (ev.data.size > 0) recChunksRef.current.push(ev.data);
    };
    rec.onstop = async () => {
      const blob = new Blob(recChunksRef.current, { type: 'video/webm' });
      const fd = new FormData();
      fd.append('video', blob, 'raw_cam.webm');
      setRecStatus('Сохранение ролика на сервер…');
      try {
        const res = await fetch('/api/scanner/save-recording', { method: 'POST', body: fd });
        const d = await res.json();
        if (d.ok) {
          setRecStatus(`✅ Сохранено в cv/${d.filename} (${d.size_mb} МБ). Можно прогонять YOLO!`);
        } else {
          setRecStatus('Не удалось сохранить запись');
        }
      } catch {
        setRecStatus('Ошибка отправки записи');
      }
    };
    recorderRef.current = rec;
    rec.start(250);
    setRecording(true);
  };

  // Fetch single frame from Xiaomi IP Webcam via backend CORS-free proxy
  const fetchIpSnapshot = async (autoScan = false) => {
    setIpLoading(true);
    setCamError(null);
    try {
      const r = await fetch(`/api/scanner/ipcam-snapshot?url=${encodeURIComponent(ipUrl.trim())}`);
      if (!r.ok) {
        const err = await r.json().catch(() => ({ detail: `HTTP ${r.status}` }));
        throw new Error(err.detail || 'Камера недоступна');
      }
      const blob = await r.blob();
      const dataUrl = await new Promise<string>((resolve) => {
        const fr = new FileReader();
        fr.onloadend = () => resolve(String(fr.result));
        fr.readAsDataURL(blob);
      });
      setSnapshotUrl(dataUrl);
      if (autoScan) await runAiScan(dataUrl);
    } catch (err) {
      setCamError(
        `Не удалось подключиться к IP Webcam: ${err instanceof Error ? err.message : 'ошибка'}. Проверьте adb forward tcp:8080 tcp:8080 и адрес.`
      );
      setIpLive(false);
    } finally {
      setIpLoading(false);
    }
  };

  // Optional live polling preview for IP Webcam (every 600ms)
  useEffect(() => {
    if (!open || tab !== 'ipcam' || !ipLive) return;
    const id = window.setInterval(() => {
      fetchIpSnapshot(false);
    }, 650);
    return () => clearInterval(id);
  }, [open, tab, ipLive, ipUrl]);

  // Upload photo or video file
  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCamError(null);
    if (file.type.startsWith('video/')) {
      const url = URL.createObjectURL(file);
      setUploadedVideoUrl(url);
      setSnapshotUrl(null);
    } else {
      setUploadedVideoUrl(null);
      const fr = new FileReader();
      fr.onload = () => {
        const img = new Image();
        img.onload = () => {
          const maxW = 960;
          const sc = Math.min(1, maxW / img.width);
          const c = document.createElement('canvas');
          c.width = Math.round(img.width * sc);
          c.height = Math.round(img.height * sc);
          c.getContext('2d')?.drawImage(img, 0, 0, c.width, c.height);
          setSnapshotUrl(c.toDataURL('image/jpeg', 0.85));
        };
        img.src = String(fr.result);
      };
      fr.readAsDataURL(file);
    }
    e.target.value = '';
  };

  // Generate clean synthetic sample photo so user can try the editor even without a camera!
  const loadSampleRoom = () => {
    const c = document.createElement('canvas');
    c.width = 768;
    c.height = 480;
    const ctx = c.getContext('2d')!;
    ctx.fillStyle = '#262f3e';
    ctx.fillRect(0, 0, 768, 480);
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    for (let x = 0; x < 768; x += 48) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 480); ctx.stroke(); }
    for (let y = 0; y < 480; y += 48) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(768, y); ctx.stroke(); }
    // Door frame on right
    ctx.fillStyle = '#141b26';
    ctx.fillRect(600, 68, 120, 345);
    ctx.strokeStyle = '#64748b'; ctx.lineWidth = 4; ctx.strokeRect(600, 68, 120, 345);
    ctx.fillStyle = '#94a3b8'; ctx.font = 'bold 16px monospace'; ctx.fillText('ДВЕРЬ', 632, 246);
    // 3 bright books
    for (const [bx, by, col] of [[80, 118, '#f97316'], [202, 122, '#0ea5e9'], [125, 208, '#eab308']] as const) {
      ctx.fillStyle = col; ctx.fillRect(bx, by, 102, 58);
      ctx.fillStyle = 'rgba(255,255,255,0.22)'; ctx.fillRect(bx + 8, by + 8, 86, 10);
    }
    // 2 bottles
    for (const bx of [360, 436]) {
      ctx.fillStyle = '#38bdf8'; ctx.fillRect(bx, 88, 48, 70);
      ctx.fillStyle = '#e2e8f0'; ctx.fillRect(bx + 14, 78, 20, 10);
    }
    // Backpack / toolbox
    ctx.fillStyle = '#92400e'; ctx.fillRect(334, 290, 130, 82);
    ctx.fillStyle = '#fbbf24'; ctx.fillRect(378, 290, 42, 14);

    const url = c.toDataURL('image/jpeg', 0.88);
    setSnapshotUrl(url);
    runAiScan(url);
  };

  // Run AI Scan on captured snapshot
  const runAiScan = async (imgOverride?: string) => {
    const img = imgOverride ?? snapshotUrl;
    if (!img) return;
    setScanning(true);
    setScanMeta(null);
    setIpLive(false);
    try {
      const res = await fetch('/api/scanner/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ image_base64: img, provider, room_name: roomName }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setObjects(data.objects || []);
      setSelectedId(data.objects?.[0]?.id ?? null);
      setScanMeta({ provider: data.provider, latency: data.latency_ms, note: data.note });
    } catch (err) {
      setCamError(`Ошибка сканирования: ${err instanceof Error ? err.message : 'сбой'}`);
    } finally {
      setScanning(false);
    }
  };

  // --- Interactive Box Drawing / Dragging / Resizing ---
  const getNormCoords = (e: React.PointerEvent): [number, number] => {
    const el = stageRef.current;
    if (!el) return [0, 0];
    const r = el.getBoundingClientRect();
    return [
      Math.max(0, Math.min(1, (e.clientX - r.left) / r.width)),
      Math.max(0, Math.min(1, (e.clientY - r.top) / r.height)),
    ];
  };

  const onStagePointerDown = (e: React.PointerEvent) => {
    if (!snapshotUrl || !drawMode) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    const [nx, ny] = getNormCoords(e);
    setDrag({ kind: 'draw', startX: nx, startY: ny, curX: nx, curY: ny });
  };

  const onStagePointerMove = (e: React.PointerEvent) => {
    if (!drag) return;
    const [nx, ny] = getNormCoords(e);
    if (drag.kind === 'draw') {
      setDrag({ ...drag, curX: nx, curY: ny });
    } else if (drag.kind === 'move') {
      const dx = nx - drag.startX;
      const dy = ny - drag.startY;
      const [ox, oy, ow, oh] = drag.origBox;
      const x = Math.max(0, Math.min(1 - ow, ox + dx));
      const y = Math.max(0, Math.min(1 - oh, oy + dy));
      setObjects((prev) =>
        prev.map((o) => (o.id === drag.id ? { ...o, box: [x, y, ow, oh], user_edited: true } : o))
      );
    } else if (drag.kind === 'resize') {
      const [ox, oy, ow, oh] = drag.origBox;
      const w = Math.max(0.03, Math.min(1 - ox, ow + (nx - drag.startX)));
      const h = Math.max(0.03, Math.min(1 - oy, oh + (ny - drag.startY)));
      setObjects((prev) =>
        prev.map((o) => (o.id === drag.id ? { ...o, box: [ox, oy, w, h], user_edited: true } : o))
      );
    }
  };

  const onStagePointerUp = () => {
    if (!drag) return;
    if (drag.kind === 'draw') {
      const x = Math.min(drag.startX, drag.curX);
      const y = Math.min(drag.startY, drag.curY);
      const w = Math.abs(drag.curX - drag.startX);
      const h = Math.abs(drag.curY - drag.startY);
      if (w >= 0.03 && h >= 0.03) {
        const newId = `OBJ-${String(objects.length + 1).padStart(2, '0')}`;
        const item: ScannedObject = {
          id: newId,
          detected_class: 'Добавлено вручную',
          ai_guess: 'Ручная рамка',
          label: `Новый объект #${objects.length + 1}`,
          role: 'pallet',
          confidence: 1.0,
          box: [Number(x.toFixed(4)), Number(y.toFixed(4)), Number(w.toFixed(4)), Number(h.toFixed(4))],
          unit_price_kgs: 8000,
          track_theft: true,
          user_edited: true,
        };
        setObjects((prev) => [...prev, item]);
        setSelectedId(newId);
        setDrawMode(false);
      }
    }
    setDrag(null);
  };

  const updateObj = (id: string, patch: Partial<ScannedObject>) => {
    setObjects((prev) => prev.map((o) => (o.id === id ? { ...o, ...patch, user_edited: true } : o)));
  };

  const deleteObj = (id: string) => {
    setObjects((prev) => {
      const next = prev.filter((o) => o.id !== id);
      if (selectedId === id) setSelectedId(next[0]?.id ?? null);
      return next;
    });
  };

  const handleSaveAndApply = async () => {
    setSaving(true);
    try {
      const payload: RoomSceneConfig = {
        room_name: roomName.trim() || 'Мой макет / комната',
        source: tab,
        objects,
        snapshot_preview: snapshotUrl,
      };
      const res = await fetch('/api/scanner/save?apply_to_twin=true', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data.ok) {
        onApplied(data.summary);
        onClose();
      }
    } finally {
      setSaving(false);
    }
  };

  const handleResetDefault = async () => {
    await fetch('/api/scanner/config', { method: 'DELETE' });
    setObjects([]);
    setSnapshotUrl(null);
    setSelectedId(null);
    setScanMeta(null);
    onApplied('Восстановлен стандартный объект ЖК «Ала-Тоо» (17/20 паллет)');
    onClose();
  };

  if (!open) return null;

  const selectedObj = objects.find((o) => o.id === selectedId) ?? null;
  const countByRole = (r: ScanRoleType) => objects.filter((o) => o.role === r).length;

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-3">
      <div className="w-full max-w-5xl h-[88vh] cmd-panel rounded-xl border-sky-500/45 shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <ScanLine className="w-4 h-4 text-sky-400 shrink-0" />
            <div>
              <h2 className="text-sm font-bold text-white leading-tight">
                AI-Сканер комнаты и редактор объектов
              </h2>
              <p className="text-[10px] text-slate-400">
                1. Подключите камеру / фото → 2. ИИ предположит предметы → 3. Измените, удалите или дорисуйте → 4. Примените в 3D
              </p>
            </div>
          </div>
          <button onClick={onClose} className="p-1.5 rounded-md text-slate-400 hover:text-white hover:bg-slate-800">
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body: Left (Camera / Interactive Editor) + Right (Object Catalog Editor) */}
        <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
          {/* LEFT STAGE */}
          <div className="flex-1 flex flex-col p-3 gap-2 min-w-0 min-h-0">
            {/* Source Tabs */}
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="inline-flex p-0.5 rounded-lg bg-slate-950 border border-slate-800 text-[11px]">
                <button
                  onClick={() => { setTab('webcam'); setIpLive(false); }}
                  className={`px-2.5 py-1 rounded-md flex items-center gap-1 font-medium ${
                    tab === 'webcam' ? 'bg-sky-500/25 text-sky-100 border border-sky-400/60' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Camera className="w-3.5 h-3.5" />
                  Веб-камера / USB
                </button>
                <button
                  onClick={() => { setTab('ipcam'); stopWebcam(); }}
                  className={`px-2.5 py-1 rounded-md flex items-center gap-1 font-medium ${
                    tab === 'ipcam' ? 'bg-sky-500/25 text-sky-100 border border-sky-400/60' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5" />
                  Xiaomi IP Webcam
                </button>
                <button
                  onClick={() => { setTab('file'); stopWebcam(); setIpLive(false); }}
                  className={`px-2.5 py-1 rounded-md flex items-center gap-1 font-medium ${
                    tab === 'file' ? 'bg-sky-500/25 text-sky-100 border border-sky-400/60' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Upload className="w-3.5 h-3.5" />
                  Фото / Видео
                </button>
              </div>

              <button
                onClick={loadSampleRoom}
                className="text-[10.5px] px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-200"
              >
                Попробовать на примере
              </button>
            </div>

            {/* Source Toolbar */}
            {tab === 'webcam' && (
              <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                {devices.length > 0 && (
                  <select
                    value={selectedDeviceId}
                    onChange={(e) => {
                      setSelectedDeviceId(e.target.value);
                      if (camActive) startWebcam(e.target.value);
                    }}
                    className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-[10.5px] text-slate-200 max-w-[200px]"
                  >
                    {devices.map((d, i) => (
                      <option key={d.deviceId || i} value={d.deviceId}>
                        {d.label || `Камера #${i + 1}`}
                      </option>
                    ))}
                  </select>
                )}
                <button
                  onClick={() => (camActive ? stopWebcam() : startWebcam())}
                  className={`px-2.5 py-1 rounded font-semibold border ${
                    camActive
                      ? 'bg-slate-800 border-slate-600 text-slate-200'
                      : 'bg-emerald-600 hover:bg-emerald-500 border-emerald-400 text-white'
                  }`}
                >
                  {camActive ? 'Выкл. камеру' : 'Включить камеру'}
                </button>
                {camActive && (
                  <>
                    <button
                      onClick={() => {
                        const img = grabVideoFrame(videoRef.current);
                        if (img) {
                          setSnapshotUrl(img);
                          runAiScan(img);
                        }
                      }}
                      className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white font-semibold"
                    >
                      📸 Снять и сканировать
                    </button>
                    <button
                      onClick={toggleRecording}
                      className={`px-2.5 py-1 rounded font-semibold border inline-flex items-center gap-1 ${
                        recording
                          ? 'bg-rose-600 border-rose-300 text-white animate-pulse'
                          : 'bg-rose-500/15 hover:bg-rose-500/25 border-rose-500/60 text-rose-200'
                      }`}
                    >
                      {recording ? <Square className="w-3 h-3" /> : <Circle className="w-3 h-3 fill-rose-500 text-rose-500" />}
                      {recording ? `Стоп (${formatSec(recSec)})` : 'Записать комнату'}
                    </button>
                  </>
                )}
                {snapshotUrl && camActive && (
                  <button
                    onClick={() => setSnapshotUrl(null)}
                    className="px-2 py-1 rounded bg-slate-800 text-slate-300 border border-slate-700 text-[10px]"
                  >
                    Вернуться к видео
                  </button>
                )}
              </div>
            )}

            {tab === 'ipcam' && (
              <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
                <input
                  type="text"
                  value={ipUrl}
                  onChange={(e) => setIpUrl(e.target.value)}
                  placeholder="http://127.0.0.1:8080/video"
                  className="flex-1 min-w-[200px] bg-slate-950 border border-slate-700 rounded px-2.5 py-1 font-mono text-[10.5px] text-slate-100"
                />
                <button
                  onClick={() => setIpLive((v) => !v)}
                  className={`px-2.5 py-1 rounded border font-medium ${
                    ipLive ? 'bg-emerald-500/25 border-emerald-400 text-emerald-100' : 'bg-slate-800 border-slate-600 text-slate-200'
                  }`}
                >
                  {ipLive ? '● Живой поток' : 'Превью'}
                </button>
                <button
                  onClick={() => fetchIpSnapshot(true)}
                  disabled={ipLoading}
                  className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white font-semibold disabled:opacity-50"
                >
                  {ipLoading ? 'Загрузка…' : '📸 Снять и сканировать'}
                </button>
              </div>
            )}

            {tab === 'file' && (
              <div className="flex items-center gap-2 flex-wrap text-[11px]">
                <button
                  onClick={() => fileInputRef.current?.click()}
                  className="px-3 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-semibold inline-flex items-center gap-1.5"
                >
                  <Upload className="w-3.5 h-3.5" />
                  Выбрать фото или видео (.jpg / .png / .mp4)
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="image/*,video/*"
                  className="hidden"
                  onChange={handleFileChange}
                />
                {uploadedVideoUrl && !snapshotUrl && (
                  <button
                    onClick={() => {
                      const img = grabVideoFrame(uploadedVideoRef.current);
                      if (img) {
                        setSnapshotUrl(img);
                        runAiScan(img);
                      }
                    }}
                    className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white font-semibold"
                  >
                    📸 Захватить текущий кадр
                  </button>
                )}
                {uploadedVideoUrl && snapshotUrl && (
                  <button
                    onClick={() => setSnapshotUrl(null)}
                    className="px-2 py-1 rounded bg-slate-800 text-slate-300 border border-slate-700 text-[10px]"
                  >
                    Выбрать другой кадр
                  </button>
                )}
              </div>
            )}

            {camError && (
              <div className="px-2.5 py-1.5 rounded bg-rose-950/60 border border-rose-500/60 text-[10.5px] text-rose-200">
                {camError}
              </div>
            )}
            {recStatus && (
              <div className="px-2.5 py-1 rounded bg-emerald-950/50 border border-emerald-500/50 text-[10.5px] text-emerald-200 font-mono">
                {recStatus}
              </div>
            )}

            {/* Main Viewport: Live Camera OR Interactive Bounding Box Editor */}
            <div className="flex-1 min-h-0 rounded-lg border border-slate-700 bg-slate-950 relative overflow-hidden flex items-center justify-center">
              {snapshotUrl ? (
                <div
                  ref={stageRef}
                  onPointerDown={onStagePointerDown}
                  onPointerMove={onStagePointerMove}
                  onPointerUp={onStagePointerUp}
                  className={`relative inline-flex max-w-full max-h-full select-none ${drawMode ? 'cursor-crosshair' : 'cursor-default'}`}
                >
                  <img
                    src={snapshotUrl}
                    alt="Room snapshot"
                    draggable={false}
                    className="block max-w-full max-h-[56vh] w-auto h-auto pointer-events-none"
                  />

                  {/* Render Editable Bounding Boxes */}
                  {objects.map((o, idx) => {
                    const meta = SCAN_ROLE_META[o.role] ?? SCAN_ROLE_META.tools;
                    const isSel = o.id === selectedId;
                    const [bx, by, bw, bh] = o.box;
                    return (
                      <div
                        key={o.id}
                        onPointerDown={(e) => {
                          if (drawMode) return;
                          e.stopPropagation();
                          setSelectedId(o.id);
                          const [nx, ny] = getNormCoords(e);
                          stageRef.current?.setPointerCapture(e.pointerId);
                          setDrag({ kind: 'move', id: o.id, startX: nx, startY: ny, origBox: [...o.box] });
                        }}
                        style={{
                          left: `${bx * 100}%`,
                          top: `${by * 100}%`,
                          width: `${bw * 100}%`,
                          height: `${bh * 100}%`,
                          borderColor: meta.color,
                          backgroundColor: isSel ? `${meta.color}28` : `${meta.color}12`,
                        }}
                        className={`absolute border-2 rounded-sm transition-shadow ${
                          isSel ? 'ring-2 ring-white/80 z-20 cursor-move' : 'z-10 cursor-pointer hover:brightness-125'
                        } ${o.role === 'ignore' ? 'opacity-45 border-dashed' : ''}`}
                      >
                        <div
                          style={{ backgroundColor: meta.color }}
                          className="absolute -top-4 left-0 px-1 py-px rounded-t text-[9px] font-mono font-bold text-slate-950 whitespace-nowrap max-w-[170px] truncate pointer-events-none"
                        >
                          #{idx + 1} {o.label}
                        </div>

                        {isSel && (
                          <>
                            <button
                              type="button"
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                deleteObj(o.id);
                              }}
                              className="absolute -top-2.5 -right-2.5 w-4 h-4 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center text-[9px] shadow"
                              title="Удалить рамку"
                            >
                              ×
                            </button>
                            <div
                              onPointerDown={(e) => {
                                e.stopPropagation();
                                const [nx, ny] = getNormCoords(e);
                                stageRef.current?.setPointerCapture(e.pointerId);
                                setDrag({ kind: 'resize', id: o.id, startX: nx, startY: ny, origBox: [...o.box] });
                              }}
                              className="absolute -bottom-1.5 -right-1.5 w-3.5 h-3.5 rounded-sm bg-white border-2 border-slate-900 cursor-nwse-resize"
                              title="Потяните, чтобы изменить размер"
                            />
                          </>
                        )}
                      </div>
                    );
                  })}

                  {/* Active New Box Preview while drawing */}
                  {drag?.kind === 'draw' && (
                    <div
                      style={{
                        left: `${Math.min(drag.startX, drag.curX) * 100}%`,
                        top: `${Math.min(drag.startY, drag.curY) * 100}%`,
                        width: `${Math.abs(drag.curX - drag.startX) * 100}%`,
                        height: `${Math.abs(drag.curY - drag.startY) * 100}%`,
                      }}
                      className="absolute border-2 border-dashed border-sky-300 bg-sky-400/20 pointer-events-none z-30"
                    />
                  )}

                  {scanning && (
                    <div className="absolute inset-0 bg-slate-950/70 flex flex-col items-center justify-center gap-2 z-40">
                      <Loader2 className="w-7 h-7 animate-spin text-sky-400" />
                      <span className="text-xs font-medium text-sky-100">
                        ИИ сканирует предметы в комнате…
                      </span>
                    </div>
                  )}
                </div>
              ) : tab === 'webcam' && camActive ? (
                <video ref={videoRef} autoPlay playsInline muted className="w-full h-full object-contain" />
              ) : tab === 'file' && uploadedVideoUrl ? (
                <video ref={uploadedVideoRef} src={uploadedVideoUrl} controls className="w-full h-full object-contain" />
              ) : (
                <div className="text-center p-6 max-w-md space-y-2 text-xs text-slate-400">
                  <Camera className="w-10 h-10 mx-auto text-slate-600" />
                  <p className="text-slate-200 font-medium">
                    {tab === 'webcam'
                      ? 'Нажмите «Включить камеру» (подходит ноутбук или телефон через USB DroidCam / Iriun)'
                      : tab === 'ipcam'
                      ? 'Запустите IP Webcam на Xiaomi Mi 12T, выполните adb forward tcp:8080 tcp:8080 и нажмите «Снять и сканировать»'
                      : 'Загрузите фото или 50-сек видео комнаты с телефона'}
                  </p>
                  <p className="text-[10.5px] text-slate-500">
                    Или нажмите «Попробовать на примере», чтобы сразу протестировать разметку предметов.
                  </p>
                </div>
              )}
            </div>

            {/* Editor Toolbar below snapshot */}
            {snapshotUrl && (
              <div className="flex items-center justify-between gap-2 flex-wrap text-[11px]">
                <div className="flex items-center gap-1.5">
                  <select
                    value={provider}
                    onChange={(e) => setProvider(e.target.value as ScanProvider)}
                    className="bg-slate-950 border border-slate-700 rounded px-2 py-1 text-[10.5px] font-mono text-slate-200"
                    title="Движок распознавания"
                  >
                    <option value="auto">ИИ: Auto (Gemini → YOLO)</option>
                    <option value="gemini">Gemini Flash Vision</option>
                    <option value="yolo">Local YOLO11</option>
                    <option value="demo">Демо-рамки</option>
                  </select>
                  <button
                    onClick={() => runAiScan()}
                    disabled={scanning}
                    className="px-2.5 py-1 rounded bg-sky-600 hover:bg-sky-500 text-white font-semibold inline-flex items-center gap-1 disabled:opacity-50"
                  >
                    <ScanLine className="w-3.5 h-3.5" />
                    Пересканировать
                  </button>
                  <button
                    onClick={() => setDrawMode((v) => !v)}
                    className={`px-2.5 py-1 rounded border font-semibold inline-flex items-center gap-1 ${
                      drawMode
                        ? 'bg-amber-500/25 border-amber-400 text-amber-100'
                        : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-slate-200'
                    }`}
                  >
                    <PlusSquare className="w-3.5 h-3.5" />
                    {drawMode ? 'Тяните рамку на фото…' : '+ Нарисовать рамку'}
                  </button>
                </div>
                {scanMeta && (
                  <span className="text-[9.5px] font-mono text-emerald-300 truncate">
                    {scanMeta.provider} • {scanMeta.latency}ms
                  </span>
                )}
              </div>
            )}
            {scanMeta?.note && (
              <div className="text-[10px] text-slate-400 leading-snug">{scanMeta.note}</div>
            )}
          </div>

          {/* RIGHT SIDEBAR: Object Editor & Catalog */}
          <div className="w-full lg:w-[320px] shrink-0 border-t lg:border-t-0 lg:border-l border-slate-800 bg-slate-950/50 flex flex-col min-h-0">
            <div className="p-3 border-b border-slate-800 space-y-2">
              <input
                type="text"
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                placeholder="Название комнаты / объекта"
                className="w-full bg-slate-900 border border-slate-700 rounded-md px-2.5 py-1 text-xs font-semibold text-white outline-none focus:border-sky-400"
              />
              <div className="flex items-center gap-1.5 flex-wrap font-mono text-[9.5px]">
                <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/40">
                  Паллет: {countByRole('pallet')}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/40">
                  Армат.: {countByRole('rebar')}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/40">
                  Прочее: {countByRole('tools')}
                </span>
                <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/40">
                  КПП: {countByRole('kpp_door')}
                </span>
              </div>
            </div>

            {/* Selected Object Editor */}
            {selectedObj ? (
              <div className="p-3 border-b border-slate-800 bg-slate-900/60 space-y-2 text-[11px]">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-mono text-sky-300 font-semibold">
                    ИИ: «{selectedObj.detected_class}» ({Math.round(selectedObj.confidence * 100)}%)
                  </span>
                  <button
                    onClick={() => deleteObj(selectedObj.id)}
                    className="text-rose-400 hover:text-rose-200 inline-flex items-center gap-0.5 text-[10px]"
                  >
                    <Trash2 className="w-3 h-3" />
                    Удалить
                  </button>
                </div>

                <div>
                  <label className="text-[9.5px] text-slate-400 block mb-0.5">Название в 3D-двойнике</label>
                  <input
                    type="text"
                    value={selectedObj.label}
                    onChange={(e) => updateObj(selectedObj.id, { label: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs text-white outline-none focus:border-emerald-400"
                  />
                </div>

                <div>
                  <label className="text-[9.5px] text-slate-400 block mb-0.5">Роль на стройке</label>
                  <select
                    value={selectedObj.role}
                    onChange={(e) => {
                      const role = e.target.value as ScanRoleType;
                      const m = SCAN_ROLE_META[role];
                      updateObj(selectedObj.id, {
                        role,
                        unit_price_kgs: m.defaultPrice,
                        track_theft: m.trackable,
                      });
                    }}
                    className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs text-white outline-none focus:border-emerald-400"
                  >
                    {ROLE_OPTIONS.map(([val, meta]) => (
                      <option key={val} value={val}>
                        {meta.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="flex items-center gap-2">
                  <div className="flex-1">
                    <label className="text-[9.5px] text-slate-400 block mb-0.5">Цена (сом)</label>
                    <input
                      type="number"
                      min={0}
                      step={500}
                      value={selectedObj.unit_price_kgs}
                      onChange={(e) =>
                        updateObj(selectedObj.id, { unit_price_kgs: Math.max(0, Number(e.target.value) || 0) })
                      }
                      className="w-full bg-slate-950 border border-slate-700 rounded px-2 py-1 text-xs font-mono text-white"
                    />
                  </div>
                  <label className="flex items-center gap-1.5 text-[10.5px] text-slate-200 pt-4 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={selectedObj.track_theft}
                      onChange={(e) => updateObj(selectedObj.id, { track_theft: e.target.checked })}
                      className="accent-emerald-500"
                    />
                    Охрана
                  </label>
                </div>
              </div>
            ) : (
              <div className="p-3 border-b border-slate-800 text-[10.5px] text-slate-500">
                Кликните по любой рамке на кадре, чтобы переименовать, сменить роль или удалить.
              </div>
            )}

            {/* List of all detected/added objects */}
            <div className="flex-1 overflow-y-auto sc-scroll p-2 space-y-1">
              {objects.map((o, idx) => {
                const meta = SCAN_ROLE_META[o.role] ?? SCAN_ROLE_META.tools;
                const isSel = o.id === selectedId;
                return (
                  <div
                    key={o.id}
                    onClick={() => setSelectedId(o.id)}
                    className={`flex items-center justify-between gap-2 px-2 py-1.5 rounded-md border text-[10.5px] cursor-pointer transition-colors ${
                      isSel
                        ? 'bg-slate-800 border-sky-400 text-white'
                        : 'bg-slate-900/70 border-slate-800 text-slate-300 hover:border-slate-600'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: meta.color }}
                      />
                      <div className="min-w-0 leading-tight">
                        <div className="font-medium truncate">
                          #{idx + 1} {o.label}
                        </div>
                        <div className="text-[9px] text-slate-500 truncate">
                          {meta.label}
                          {o.user_edited ? ' • изм.' : ''}
                        </div>
                      </div>
                    </div>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteObj(o.id);
                      }}
                      className="p-1 text-slate-500 hover:text-rose-400 shrink-0"
                      title="Удалить"
                    >
                      <X className="w-3 h-3" />
                    </button>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-4 py-2.5 border-t border-slate-800 flex items-center justify-between gap-2 shrink-0">
          <button
            onClick={handleResetDefault}
            className="flex items-center gap-1 px-2.5 py-1.5 rounded-md bg-slate-900 hover:bg-slate-800 border border-slate-700 text-[11px] text-slate-300"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Сбросить к ЖК «Ала-Тоо»
          </button>

          <div className="flex items-center gap-2">
            <button
              onClick={onClose}
              className="px-3 py-1.5 rounded-md bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
            >
              Отмена
            </button>
            <button
              onClick={handleSaveAndApply}
              disabled={saving || objects.length === 0}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-xs font-semibold text-white"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
              Сохранить и применить к 3D ({objects.filter((o) => o.role !== 'ignore').length})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
