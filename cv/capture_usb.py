"""
SiteTwin AI — Режим А: Захват живого потока с Xiaomi Mi 12T по USB (IP Webcam).

Подготовка:
  1. На Xiaomi Mi 12T включите «Отладку по USB» и приложение «IP Webcam» (1280x720 или 640x480).
  2. Подключите телефон кабелем и выполните:
       adb forward tcp:8080 tcp:8080
  3. Запустите запись чистого raw_cam.mp4 (с опциональным живым YOLO-превью):
       python cv/capture_usb.py --out cv/raw_cam.mp4 --yolo

Управление в окне:
  R — старт / стоп записи чистого raw_cam.mp4
  Q — выход
"""

from __future__ import annotations

import argparse
import json
import threading
import time
from pathlib import Path
from typing import Optional

import cv2
import numpy as np


class LatestFrameGrabber:
    """Dedicated reader thread so OpenCV never accumulates stale latency frames."""

    def __init__(self, url: str) -> None:
        self.url = url
        self.cap = cv2.VideoCapture(url)
        self.cap.set(cv2.CAP_PROP_BUFFERSIZE, 1)
        self._lock = threading.Lock()
        self._frame: Optional[np.ndarray] = None
        self._ts: float = 0.0
        self._running = True
        self._thread = threading.Thread(target=self._loop, daemon=True)
        self._thread.start()

    def _loop(self) -> None:
        while self._running:
            ok, frame = self.cap.read()
            if ok and frame is not None:
                with self._lock:
                    self._frame = frame
                    self._ts = time.monotonic()
            else:
                time.sleep(0.03)

    def read(self) -> tuple[Optional[np.ndarray], float]:
        with self._lock:
            if self._frame is None:
                return None, 0.0
            return self._frame.copy(), self._ts

    def stop(self) -> None:
        self._running = False
        self._thread.join(timeout=1.5)
        self.cap.release()


def draw_roi_guide(frame: np.ndarray, cfg: dict) -> np.ndarray:
    h, w = frame.shape[:2]
    vis = frame.copy()
    colors = {
        "warehouse_1": (245, 158, 11),
        "warehouse_2": (56, 189, 248),
        "site_work": (34, 197, 94),
    }
    labels = {
        "warehouse_1": "SKLAD #1 (knigi=pallety)",
        "warehouse_2": "SKLAD #2 (butylki=armatura)",
        "site_work": "ZONA RABOT",
    }
    for name, poly in cfg.get("zones", {}).items():
        pts = np.array([[int(px * w), int(py * h)] for px, py in poly], dtype=np.int32)
        c = colors.get(name, (200, 200, 200))
        cv2.polylines(vis, [pts], True, c, 2)
        cv2.putText(vis, labels.get(name, name), tuple(pts[0] + [4, 18]), cv2.FONT_HERSHEY_SIMPLEX, 0.52, c, 2)
    kpp = cfg.get("kpp_line", [[0.8, 0.15], [0.8, 0.85]])
    p1 = (int(kpp[0][0] * w), int(kpp[0][1] * h))
    p2 = (int(kpp[1][0] * w), int(kpp[1][1] * h))
    cv2.line(vis, p1, p2, (60, 60, 255), 3)
    cv2.putText(vis, "KPP LINE", (p1[0] - 42, max(20, p1[1] - 8)), cv2.FONT_HERSHEY_SIMPLEX, 0.55, (60, 60, 255), 2)
    return vis


def main() -> None:
    parser = argparse.ArgumentParser(description="SiteTwin AI — Xiaomi USB IP Webcam Recorder")
    parser.add_argument("--url", default="http://127.0.0.1:8080/video", help="IP Webcam MJPEG URL (or 0 for laptop cam)")
    parser.add_argument("--out", default="cv/raw_cam.mp4", help="Output path for clean raw MP4")
    parser.add_argument("--roi", default="cv/roi_config.json", help="ROI guide JSON")
    parser.add_argument("--fps", type=float, default=20.0, help="Recording FPS for raw_cam.mp4")
    parser.add_argument("--yolo", action="store_true", help="Enable live yolo11n preview overlay (~5-6 FPS)")
    parser.add_argument("--model", default="yolo11n.pt", help="YOLO weights or yolo11n.onnx for live preview")
    parser.add_argument("--autostart", action="store_true", help="Start recording immediately on first frame")
    args = parser.parse_args()

    src = int(args.url) if args.url.isdigit() else args.url
    roi_cfg = json.loads(Path(args.roi).read_text(encoding="utf-8")) if Path(args.roi).exists() else {}

    model = None
    if args.yolo:
        from ultralytics import YOLO

        model = YOLO(args.model)

    grabber = LatestFrameGrabber(src)  # type: ignore[arg-type]
    out_path = Path(args.out)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    log_path = out_path.with_suffix(".live.jsonl")

    writer: Optional[cv2.VideoWriter] = None
    log_fp = None
    recording = args.autostart
    rec_start = 0.0
    last_yolo_ts = 0.0
    last_boxes: list[tuple[int, int, int, int, str]] = []
    class_map = {73: "PALLETA(book)", 39: "ARMATURA(bottle)", 67: "PHONE", 0: "PERSON"}

    print(f"[SiteTwin CV] Подключение к {args.url}... (R = запись, Q = выход)")
    try:
        while True:
            frame, _ = grabber.read()
            if frame is None:
                time.sleep(0.05)
                continue

            h, w = frame.shape[:2]
            now = time.monotonic()

            if recording and writer is None:
                fourcc = cv2.VideoWriter_fourcc(*"mp4v")
                writer = cv2.VideoWriter(str(out_path), fourcc, args.fps, (w, h))
                log_fp = log_path.open("w", encoding="utf-8")
                rec_start = now
                print(f"[SiteTwin CV] ● ЗАПИСЬ СТАРТОВАЛА -> {out_path}")

            if recording and writer is not None:
                writer.write(frame)  # STRICTLY clean unannotated frame for Mode B!

            # Run lightweight YOLO preview at ~5.5 FPS
            if model is not None and (now - last_yolo_ts) >= 0.18:
                last_yolo_ts = now
                res = model.predict(frame, classes=[0, 39, 67, 73], conf=0.35, verbose=False)[0]
                last_boxes = []
                for b in res.boxes:
                    cls_id = int(b.cls[0])
                    conf = float(b.conf[0])
                    x1, y1, x2, y2 = map(int, b.xyxy[0].tolist())
                    label = f"{class_map.get(cls_id, str(cls_id))} {conf:.2f}"
                    last_boxes.append((x1, y1, x2, y2, label))
                if recording and log_fp is not None:
                    log_fp.write(
                        json.dumps({"t": round(now - rec_start, 2), "count": len(last_boxes)}) + "\n"
                    )

            vis = draw_roi_guide(frame, roi_cfg)
            for x1, y1, x2, y2, label in last_boxes:
                cv2.rectangle(vis, (x1, y1), (x2, y2), (16, 185, 129), 2)
                cv2.putText(vis, label, (x1, max(16, y1 - 6)), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (16, 185, 129), 2)

            if recording:
                elapsed = now - rec_start
                cv2.circle(vis, (24, 26), 8, (0, 0, 255), -1)
                cv2.putText(
                    vis,
                    f"REC {elapsed:05.1f}s / 50.0s  [R=STOP]",
                    (40, 32),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.65,
                    (0, 0, 255),
                    2,
                )
            else:
                cv2.putText(
                    vis,
                    "STANDBY  [R=REC raw_cam.mp4 | Q=QUIT]",
                    (18, 32),
                    cv2.FONT_HERSHEY_SIMPLEX,
                    0.62,
                    (255, 255, 255),
                    2,
                )

            cv2.imshow("SiteTwin AI - Xiaomi USB Capture", vis)
            key = cv2.waitKey(16) & 0xFF
            if key in (ord("q"), ord("Q"), 27):
                break
            elif key in (ord("r"), ord("R")):
                if recording:
                    recording = False
                    if writer is not None:
                        writer.release()
                        writer = None
                    if log_fp is not None:
                        log_fp.close()
                        log_fp = None
                    print(f"[SiteTwin CV] ■ Запись остановлена: {out_path}")
                else:
                    recording = True
    finally:
        if writer is not None:
            writer.release()
        if log_fp is not None:
            log_fp.close()
        grabber.stop()
        cv2.destroyAllWindows()


if __name__ == "__main__":
    main()
