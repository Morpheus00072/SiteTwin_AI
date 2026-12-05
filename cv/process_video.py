"""
SiteTwin AI — Режим Б: Офлайн-прогон raw_cam.mp4 для идеальной синхронизации с 3D.

Модели (по контракту v3):
  1. yolo11m.pt + ByteTrack (persist=True) + debounce 1.2 сек:
       book (73)       -> Паллеты с газоблоком
       bottle (39)     -> Связки арматуры
       cell phone (67) -> Нарушение дисциплины (простой)
       person (0)      -> Рабочий (пересечение линии КПП)
  2. yolo11n-pose.pt:
       Keypoints головы (nose, eyes, ears) -> проверка HSV-маски яркой кепки.

Выход:
  - backend/data/demo/annotated.mp4 (перекодируется в H.264 для Chrome, если есть ffmpeg)
  - backend/data/demo/cv_timeline.json (master clock = video.currentTime в браузере)

Запуск:
  python cv/process_video.py --input cv/raw_cam.mp4
  python cv/process_video.py --input cv/raw_cam.mp4 --fast   # yolo11n для живого перезапуска перед жюри
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import time
from collections import deque
from pathlib import Path
from typing import Any, Deque, Dict, List, Optional, Tuple

import cv2
import numpy as np


class DebouncedValue:
    """Requires a candidate value to remain stable for `hold_sec` before committing."""

    def __init__(self, initial: Any, hold_sec: float = 1.2) -> None:
        self.value = initial
        self.hold_sec = hold_sec
        self._cand = initial
        self._cand_since = 0.0

    def update(self, new_val: Any, now_sec: float) -> Any:
        if new_val == self.value:
            self._cand = new_val
            self._cand_since = now_sec
            return self.value
        if new_val != self._cand:
            self._cand = new_val
            self._cand_since = now_sec
            return self.value
        if (now_sec - self._cand_since) >= self.hold_sec:
            self.value = new_val
        return self.value


def point_in_poly(pt: Tuple[float, float], poly_px: np.ndarray) -> bool:
    return cv2.pointPolygonTest(poly_px, pt, False) >= 0


def check_cap_hsv(
    frame_bgr: np.ndarray,
    head_center: Tuple[int, int],
    radius: int,
    lower: np.ndarray,
    upper: np.ndarray,
    min_ratio: float,
) -> Tuple[bool, float]:
    h, w = frame_bgr.shape[:2]
    cx, cy = head_center
    r = max(12, min(90, radius))
    # Shift slightly upward to center over the cap crown
    y1, y2 = max(0, int(cy - r * 1.25)), min(h, int(cy + r * 0.55))
    x1, x2 = max(0, cx - r), min(w, cx + r)
    crop = frame_bgr[y1:y2, x1:x2]
    if crop.size == 0:
        return True, 0.0
    hsv = cv2.cvtColor(crop, cv2.COLOR_BGR2HSV)
    mask = cv2.inRange(hsv, lower, upper)
    ratio = float(np.count_nonzero(mask)) / float(mask.size)
    return ratio >= min_ratio, round(ratio, 3)


def reencode_h264(src_mp4: Path, dst_mp4: Path) -> None:
    """Chrome/Edge cannot play OpenCV `mp4v`; convert to H.264 `yuv420p` when ffmpeg is present."""
    ffmpeg = shutil.which("ffmpeg")
    if not ffmpeg:
        print("[WARN] ffmpeg не найден — оставляю mp4v. Для Chrome установите ffmpeg (winget install Gyan.FFmpeg).")
        if src_mp4 != dst_mp4:
            shutil.move(str(src_mp4), str(dst_mp4))
        return
    cmd = [
        ffmpeg,
        "-y",
        "-i",
        str(src_mp4),
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-crf",
        "23",
        "-pix_fmt",
        "yuv420p",
        "-movflags",
        "+faststart",
        str(dst_mp4),
    ]
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if src_mp4 != dst_mp4 and src_mp4.exists():
        src_mp4.unlink()
    print(f"[OK] Перекодировано в H.264 для браузера -> {dst_mp4}")


def main() -> None:
    parser = argparse.ArgumentParser(description="SiteTwin AI — Offline YOLO11m + Pose CV Processor")
    parser.add_argument("--input", required=True, help="Clean input video (e.g. cv/raw_cam.mp4)")
    parser.add_argument("--roi", default="cv/roi_config.json", help="ROI & HSV config JSON")
    parser.add_argument("--out-video", default="backend/data/demo/annotated.mp4", help="Annotated MP4 output")
    parser.add_argument("--out-json", default="backend/data/cv_timeline.json", help="Timeline JSON output")
    parser.add_argument("--cap-preset", default=None, help="Override cap HSV preset: lime|orange|blue|custom")
    parser.add_argument("--fast", action="store_true", help="Use yolo11n for quick live rerun during jury Q&A")
    parser.add_argument("--sample-hz", type=float, default=5.0, help="Timeline sampling frequency (Hz)")
    parser.add_argument("--conf", type=float, default=0.30, help="Detection confidence threshold")
    args = parser.parse_args()

    from ultralytics import YOLO

    t0 = time.perf_counter()
    roi_cfg = json.loads(Path(args.roi).read_text(encoding="utf-8"))
    debounce_sec = float(roi_cfg.get("debounce_sec", 1.2))
    preset_name = args.cap_preset or roi_cfg.get("active_cap_preset", "lime")
    cap_preset = roi_cfg["cap_hsv_presets"][preset_name]
    hsv_lower = np.array(cap_preset["lower"], dtype=np.uint8)
    hsv_upper = np.array(cap_preset["upper"], dtype=np.uint8)
    min_ratio = float(cap_preset.get("min_ratio", 0.08))

    det_weights = "yolo11n.pt" if args.fast else "yolo11m.pt"
    pose_weights = "yolo11n-pose.pt"
    print(f"[SiteTwin CV] Загрузка моделей: {det_weights} + {pose_weights} (cap={preset_name})...")
    det_model = YOLO(det_weights)
    pose_model = YOLO(pose_weights)

    cap = cv2.VideoCapture(args.input)
    if not cap.isOpened():
        raise SystemExit(f"Не удалось открыть видео: {args.input}")

    fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
    height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 0)
    duration = total_frames / fps if total_frames > 0 else 50.0

    out_video = Path(args.out_video)
    out_video.parent.mkdir(parents=True, exist_ok=True)
    tmp_video = out_video.with_name("_tmp_annotated.mp4")
    writer = cv2.VideoWriter(str(tmp_video), cv2.VideoWriter_fourcc(*"mp4v"), fps, (width, height))

    zones_px = {
        name: np.array([[int(px * width), int(py * height)] for px, py in pts], dtype=np.int32)
        for name, pts in roi_cfg["zones"].items()
    }
    kpp_raw = roi_cfg["kpp_line"]
    kpp_x_px = int(((kpp_raw[0][0] + kpp_raw[1][0]) * 0.5) * width)
    kpp_p1 = (int(kpp_raw[0][0] * width), int(kpp_raw[0][1] * height))
    kpp_p2 = (int(kpp_raw[1][0] * width), int(kpp_raw[1][1] * height))
    outside_right = roi_cfg.get("kpp_outside_side", "right") == "right"

    invoice_pallets = int(roi_cfg.get("invoice", {}).get("pallets", 3))
    invoice_rebar = int(roi_cfg.get("invoice", {}).get("rebar_bundles", 2))
    pallet_price = int(roi_cfg.get("pallet_price_kgs", 8000))

    db_pallets = DebouncedValue(invoice_pallets, hold_sec=debounce_sec)
    db_rebar = DebouncedValue(invoice_rebar, hold_sec=debounce_sec)
    db_helmet = DebouncedValue(True, hold_sec=0.8)
    db_phone = DebouncedValue(False, hold_sec=0.7)

    timeline_frames: List[Dict[str, Any]] = []
    events: List[Dict[str, Any]] = []
    seen_late = False
    seen_transfer = False
    seen_no_helmet = False
    seen_theft = False
    stolen_count = 0
    recent_book_inside: Deque[int] = deque(maxlen=int(fps * 2))

    sample_step = max(1, int(round(fps / args.sample_hz)))
    frame_idx = 0

    while True:
        ok, frame = cap.read()
        if not ok or frame is None:
            break
        t_sec = round(frame_idx / fps, 2)

        # 1) Object detection + ByteTrack (person=0, bottle=39, cell phone=67, book=73)
        det_res = det_model.track(
            frame,
            classes=[0, 39, 67, 73],
            conf=args.conf,
            persist=True,
            tracker="bytetrack.yaml",
            verbose=False,
        )[0]

        # 2) Pose keypoints for exact head ROI
        pose_res = pose_model.predict(frame, conf=0.30, verbose=False)[0]

        wh1_books = 0
        wh2_bottles = 0
        work_books = 0
        book_outside = False
        phone_found = False
        person_present = False
        person_norm: Tuple[float, float] = (0.85, 0.5)
        person_box: Optional[Tuple[int, int, int, int]] = None
        frame_boxes: List[Dict[str, Any]] = []

        if det_res.boxes is not None:
            for b in det_res.boxes:
                cls_id = int(b.cls[0])
                conf = float(b.conf[0])
                x1, y1, x2, y2 = map(int, b.xyxy[0].tolist())
                cx, cy = (x1 + x2) * 0.5, (y1 + y2) * 0.5
                tid = int(b.id[0]) if b.id is not None else -1

                if cls_id == 73:  # book -> pallet
                    in_wh1 = point_in_poly((cx, cy), zones_px["warehouse_1"])
                    in_work = point_in_poly((cx, cy), zones_px["site_work"])
                    is_out = (cx > kpp_x_px) if outside_right else (cx < kpp_x_px)
                    if in_wh1:
                        wh1_books += 1
                    elif in_work:
                        work_books += 1
                    if is_out:
                        book_outside = True
                    color = (0, 0, 255) if is_out else (16, 185, 129)
                    lbl = f"PALLETA #{tid} {conf:.2f}" if tid >= 0 else f"PALLETA {conf:.2f}"
                    cv2.rectangle(frame, (x1, y1), (x2, y2), color, 2)
                    cv2.putText(frame, lbl, (x1, max(16, y1 - 5)), cv2.FONT_HERSHEY_SIMPLEX, 0.48, color, 2)
                    frame_boxes.append({"cls": "book", "role": "pallet", "conf": round(conf, 2), "box": [round(x1/width, 3), round(y1/height, 3), round((x2-x1)/width, 3), round((y2-y1)/height, 3)]})

                elif cls_id == 39:  # bottle -> rebar bundle
                    if point_in_poly((cx, cy), zones_px["warehouse_2"]):
                        wh2_bottles += 1
                    cv2.rectangle(frame, (x1, y1), (x2, y2), (248, 189, 56), 2)
                    cv2.putText(frame, f"ARMATURA {conf:.2f}", (x1, max(16, y1 - 5)), cv2.FONT_HERSHEY_SIMPLEX, 0.46, (248, 189, 56), 2)
                    frame_boxes.append({"cls": "bottle", "role": "rebar", "conf": round(conf, 2), "box": [round(x1/width, 3), round(y1/height, 3), round((x2-x1)/width, 3), round((y2-y1)/height, 3)]})

                elif cls_id == 67:  # cell phone
                    phone_found = True
                    cv2.rectangle(frame, (x1, y1), (x2, y2), (0, 165, 255), 2)
                    cv2.putText(frame, f"PHONE! {conf:.2f}", (x1, max(16, y1 - 5)), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 165, 255), 2)
                    frame_boxes.append({"cls": "cell phone", "role": "phone", "conf": round(conf, 2), "box": [round(x1/width, 3), round(y1/height, 3), round((x2-x1)/width, 3), round((y2-y1)/height, 3)]})

                elif cls_id == 0:  # person
                    person_present = True
                    person_norm = (round(cx / width, 3), round(cy / height, 3))
                    person_box = (x1, y1, x2, y2)

        # Head keypoints HSV cap check via yolo11n-pose
        raw_helmet = True
        hsv_ratio = 0.0
        head_pt_norm: Optional[List[float]] = None
        if person_present:
            head_center: Optional[Tuple[int, int]] = None
            head_radius = 28
            if pose_res.keypoints is not None and len(pose_res.keypoints.xy) > 0:
                kps = pose_res.keypoints.xy[0].cpu().numpy()
                kconf = pose_res.keypoints.conf[0].cpu().numpy() if pose_res.keypoints.conf is not None else np.ones(len(kps))
                head_pts = [kps[i] for i in range(min(5, len(kps))) if kconf[i] > 0.35 and kps[i][0] > 0]
                if head_pts:
                    arr = np.array(head_pts)
                    hx, hy = int(np.mean(arr[:, 0])), int(np.mean(arr[:, 1]))
                    head_center = (hx, hy)
                    if len(arr) >= 2:
                        span = float(np.max(np.linalg.norm(arr - arr[0], axis=1)))
                        head_radius = int(max(20, span * 1.15))
                    for p in head_pts:
                        cv2.circle(frame, (int(p[0]), int(p[1])), 3, (255, 255, 0), -1)

            if head_center is None and person_box is not None:
                x1, y1, x2, y2 = person_box
                head_center = (int((x1 + x2) * 0.5), int(y1 + (y2 - y1) * 0.16))
                head_radius = int(max(18, (x2 - x1) * 0.28))

            if head_center is not None:
                raw_helmet, hsv_ratio = check_cap_hsv(frame, head_center, head_radius, hsv_lower, hsv_upper, min_ratio)
                head_pt_norm = [round(head_center[0] / width, 3), round(head_center[1] / height, 3)]
                ring_color = (16, 185, 129) if raw_helmet else (0, 0, 255)
                cv2.circle(frame, head_center, head_radius, ring_color, 2)

            if person_box is not None:
                x1, y1, x2, y2 = person_box
                pc = (16, 185, 129) if raw_helmet else (0, 0, 255)
                tag = f"WORKER | KASKA: {'OK' if raw_helmet else 'NET!'} ({int(hsv_ratio*100)}%)"
                cv2.rectangle(frame, (x1, y1), (x2, y2), pc, 2)
                cv2.putText(frame, tag, (x1, max(18, y1 - 8)), cv2.FONT_HERSHEY_SIMPLEX, 0.52, pc, 2)
                frame_boxes.append({"cls": "person", "role": "worker", "conf": 0.94, "helmet": raw_helmet, "box": [round(x1/width, 3), round(y1/height, 3), round((x2-x1)/width, 3), round((y2-y1)/height, 3)]})

        # Draw ROI overlays & HUD bar on annotated video
        for name, poly in zones_px.items():
            c = (245, 158, 11) if name == "warehouse_1" else ((248, 189, 56) if name == "warehouse_2" else (16, 185, 129))
            cv2.polylines(frame, [poly], True, c, 2)
        cv2.line(frame, kpp_p1, kpp_p2, (50, 50, 255), 3)

        # Debounced stable telemetry
        pallets_stable = int(db_pallets.update(wh1_books, t_sec))
        rebar_stable = int(db_rebar.update(wh2_bottles, t_sec))
        helmet_stable = bool(db_helmet.update(raw_helmet, t_sec)) if person_present else True
        phone_stable = bool(db_phone.update(phone_found, t_sec))
        recent_book_inside.append(wh1_books + work_books)

        # Trigger discrete semantic events
        person_inside = person_present and ((person_norm[0] < kpp_raw[0][0]) if outside_right else (person_norm[0] > kpp_raw[0][0]))
        if person_inside and not seen_late and t_sec >= 2.0:
            seen_late = True
            events.append({
                "t": t_sec,
                "id": "CV-01",
                "severity": "medium",
                "zone": "gate_kpp",
                "title": "Проход КПП (опоздание)",
                "summary": f"Рабочий пересек линию КПП на {t_sec:.1f}с — фиксация опоздания в табеле.",
            })
        if pallets_stable < invoice_pallets and work_books > 0 and not seen_transfer:
            seen_transfer = True
            events.append({
                "t": t_sec,
                "id": "CV-02",
                "severity": "low",
                "zone": "warehouse_1",
                "title": "Перенос паллеты на кладку",
                "summary": f"Склад №1: {invoice_pallets} → {pallets_stable} паллет (book перемещен в зону работ).",
            })
        if person_present and (not helmet_stable) and not seen_no_helmet:
            seen_no_helmet = True
            t_title = "Двойной алерт: без каски + телефон" if phone_stable else "Нарушение ТБ: снята каска"
            events.append({
                "t": t_sec,
                "id": "CV-03",
                "severity": "high",
                "zone": "site_work",
                "title": t_title,
                "summary": "yolo11n-pose + HSV-фильтр головы зафиксировали отсутствие каски.",
            })
        if book_outside and not seen_theft:
            seen_theft = True
            stolen_count = 1
            events.append({
                "t": t_sec,
                "id": "CV-04",
                "severity": "critical",
                "zone": "gate_kpp",
                "title": "ТРЕВОГА: хищение за КПП!",
                "summary": f"Вынос паллеты (book) за линию двери! Убыток ~{pallet_price:,} сом.".replace(",", " "),
            })

        cv2.rectangle(frame, (0, 0), (width, 34), (11, 15, 25), -1)
        hud = f"SiteTwin CV ({det_weights}+pose) | t={t_sec:05.1f}s | Pallety:{pallets_stable}/{invoice_pallets} | Armatura:{rebar_stable}/{invoice_rebar} | Kaska:{'OK' if helmet_stable else 'ALERT'}"
        cv2.putText(frame, hud, (10, 23), cv2.FONT_HERSHEY_SIMPLEX, 0.5, (226, 232, 240), 1)
        writer.write(frame)

        if frame_idx % sample_step == 0:
            # Map normalized camera coords to 3D world coords
            wx = round(-11.0 + person_norm[0] * 28.0, 2)
            wz = round(-7.0 + person_norm[1] * 17.0, 2)
            timeline_frames.append({
                "t": t_sec,
                "stage": "Хищение за КПП!" if seen_theft else ("Нарушение ТБ" if not helmet_stable else ("Работа со складом" if seen_transfer else ("Вход КПП" if seen_late else "Базовый учет"))),
                "pallets": pallets_stable,
                "rebar": rebar_stable,
                "work_pallets": work_books,
                "person_present": person_present,
                "worker_x": wx,
                "worker_z": wz,
                "helmet": helmet_stable,
                "phone": phone_stable,
                "carrying": False,
                "theft_alarm": seen_theft,
                "late_recorded": seen_late,
                "loss_kgs": stolen_count * pallet_price + (2500 if seen_no_helmet else 0),
                "head_pt": head_pt_norm,
                "boxes": frame_boxes,
            })

        frame_idx += 1

    cap.release()
    writer.release()
    reencode_h264(tmp_video, out_video)

    payload = {
        "source": "real_yolo",
        "models": [det_weights, pose_weights],
        "cap_preset": preset_name,
        "duration_sec": round(duration, 2),
        "invoice": {"pallets": invoice_pallets, "rebar_bundles": invoice_rebar},
        "class_mapping": [
            {"item": "Книги", "coco": "book", "role": "Паллеты газоблока"},
            {"item": "Бутылки", "coco": "bottle", "role": "Связки арматуры"},
            {"item": "Смартфон", "coco": "cell phone", "role": "Простой / дисциплина"},
            {"item": "Яркая кепка", "coco": "person + pose HSV", "role": "Строительная каска"},
        ],
        "zones": roi_cfg["zones"],
        "kpp_line": roi_cfg["kpp_line"],
        "events": events,
        "frames": timeline_frames,
    }
    out_json = Path(args.out_json)
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(json.dumps(payload, ensure_ascii=False), encoding="utf-8")
    elapsed = time.perf_counter() - t0
    print(f"[DONE] Обработано {frame_idx} кадров за {elapsed:.1f}с -> {out_json} ({len(timeline_frames)} точек)")


if __name__ == "__main__":
    main()
