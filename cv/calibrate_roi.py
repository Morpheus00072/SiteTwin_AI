"""
SiteTwin AI — Интерактивная калибровка ROI-зон и цвета кепки (HSV).

Запуск:
  python cv/calibrate_roi.py --video cv/raw_cam.mp4 --frame-sec 8

Пошагово в окне:
  1. Кликните 4 угла зоны warehouse_1 (Склад №1 — книги)
  2. Кликните 4 угла зоны warehouse_2 (Склад №2 — бутылки)
  3. Кликните 4 угла зоны site_work (Зона кладки)
  4. Кликните 2 точки линии kpp_line (порог двери / КПП)
  5. Кликните прямо по яркой кепке на кадре (сохранит точный HSV-диапазон `custom`)
  S — сохранить в cv/roi_config.json | R — сброс шага | N/P — кадр ±2 сек | Q — выход
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path
from typing import List, Tuple

import cv2
import numpy as np

STEPS = [
    ("warehouse_1", 4, "Кликните 4 угла: SKLAD #1 (knigi / pallety)"),
    ("warehouse_2", 4, "Кликните 4 угла: SKLAD #2 (butylki / armatura)"),
    ("site_work", 4, "Кликните 4 угла: ZONA RABOT"),
    ("kpp_line", 2, "Кликните 2 точки: LINIYA KPP (dver)"),
    ("cap_hsv", 1, "Кликните po yarkoi KEPKE (N/P smena kadra)"),
]


def main() -> None:
    parser = argparse.ArgumentParser(description="Calibrate ROI polygons & cap HSV on raw_cam.mp4")
    parser.add_argument("--video", required=True, help="Path to raw_cam.mp4")
    parser.add_argument("--roi", default="cv/roi_config.json", help="Target roi_config.json")
    parser.add_argument("--frame-sec", type=float, default=6.0, help="Initial timestamp in seconds")
    args = parser.parse_args()

    roi_path = Path(args.roi)
    cfg = json.loads(roi_path.read_text(encoding="utf-8")) if roi_path.exists() else {"zones": {}, "cap_hsv_presets": {}}

    cap = cv2.VideoCapture(args.video)
    if not cap.isOpened():
        raise SystemExit(f"Cannot open video: {args.video}")
    fps = cap.get(cv2.CAP_PROP_FPS) or 25.0
    total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT) or 1)
    cur_sec = args.frame_sec

    def read_at(sec: float) -> np.ndarray:
        idx = max(0, min(total_frames - 1, int(sec * fps)))
        cap.set(cv2.CAP_PROP_POS_FRAMES, idx)
        ok, fr = cap.read()
        if not ok or fr is None:
            raise SystemExit("Failed to read video frame")
        return fr

    frame = read_at(cur_sec)
    step_idx = 0
    collected: dict[str, List[Tuple[int, int]]] = {}
    sampled_hsv: tuple[list[int], list[int]] | None = None

    def on_mouse(event: int, x: int, y: int, _flags: int, _param: object) -> None:
        nonlocal step_idx, sampled_hsv
        if event != cv2.EVENT_LBUTTONDOWN or step_idx >= len(STEPS):
            return
        name, needed, _ = STEPS[step_idx]
        if name == "cap_hsv":
            patch = frame[max(0, y - 6) : y + 7, max(0, x - 6) : x + 7]
            hsv_patch = cv2.cvtColor(patch, cv2.COLOR_BGR2HSV)
            med = np.median(hsv_patch.reshape(-1, 3), axis=0).astype(int)
            lower = [int(max(0, med[0] - 18)), int(max(55, med[1] - 60)), int(max(55, med[2] - 70))]
            upper = [int(min(179, med[0] + 18)), 255, 255]
            sampled_hsv = (lower, upper)
            print(f"[HSV] Median={med.tolist()} -> lower={lower}, upper={upper}")
            collected[name] = [(x, y)]
            step_idx += 1
            return

        pts = collected.setdefault(name, [])
        pts.append((x, y))
        if len(pts) >= needed:
            step_idx += 1

    win = "SiteTwin AI - ROI & Cap HSV Calibrator"
    cv2.namedWindow(win)
    cv2.setMouseCallback(win, on_mouse)

    while True:
        vis = frame.copy()
        h, w = vis.shape[:2]

        for name, pts in collected.items():
            if name == "cap_hsv":
                cv2.circle(vis, pts[0], 14, (0, 255, 255), 3)
            elif name == "kpp_line":
                if len(pts) == 2:
                    cv2.line(vis, pts[0], pts[1], (50, 50, 255), 3)
                else:
                    cv2.circle(vis, pts[0], 5, (50, 50, 255), -1)
            else:
                arr = np.array(pts, dtype=np.int32)
                cv2.polylines(vis, [arr], len(pts) == 4, (16, 185, 129), 2)
                for p in pts:
                    cv2.circle(vis, p, 4, (16, 185, 129), -1)

        if step_idx < len(STEPS):
            banner = f"Step {step_idx + 1}/{len(STEPS)}: {STEPS[step_idx][2]}"
        else:
            banner = "DONE! Press [S] to save cv/roi_config.json or [Q] to exit"

        cv2.rectangle(vis, (0, 0), (w, 42), (15, 23, 42), -1)
        cv2.putText(vis, f"{banner}  (t={cur_sec:.1f}s)", (12, 27), cv2.FONT_HERSHEY_SIMPLEX, 0.56, (52, 211, 153), 2)
        cv2.imshow(win, vis)
        key = cv2.waitKey(20) & 0xFF

        if key in (ord("q"), ord("Q"), 27):
            break
        elif key in (ord("n"), ord("N")):
            cur_sec = min(total_frames / fps - 0.1, cur_sec + 2.0)
            frame = read_at(cur_sec)
        elif key in (ord("p"), ord("P")):
            cur_sec = max(0.0, cur_sec - 2.0)
            frame = read_at(cur_sec)
        elif key in (ord("r"), ord("R")):
            if step_idx > 0 and (step_idx >= len(STEPS) or not collected.get(STEPS[step_idx][0])):
                step_idx -= 1
            collected.pop(STEPS[step_idx][0], None)
        elif key in (ord("s"), ord("S")):
            for z in ("warehouse_1", "warehouse_2", "site_work"):
                if len(collected.get(z, [])) == 4:
                    cfg.setdefault("zones", {})[z] = [[round(px / w, 4), round(py / h, 4)] for px, py in collected[z]]
            if len(collected.get("kpp_line", [])) == 2:
                cfg["kpp_line"] = [[round(px / w, 4), round(py / h, 4)] for px, py in collected["kpp_line"]]
            if sampled_hsv is not None:
                cfg.setdefault("cap_hsv_presets", {})["custom"] = {
                    "label": "Calibrated cap HSV",
                    "lower": sampled_hsv[0],
                    "upper": sampled_hsv[1],
                    "min_ratio": 0.08,
                }
                cfg["active_cap_preset"] = "custom"
            roi_path.write_text(json.dumps(cfg, ensure_ascii=False, indent=2), encoding="utf-8")
            print(f"[OK] Saved -> {roi_path}")
            break

    cap.release()
    cv2.destroyAllWindows()


if __name__ == "__main__":
    main()
