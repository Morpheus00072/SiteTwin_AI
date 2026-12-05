"""
Generates a complete, high-precision 50-second `backend/data/cv_timeline.json`
matching the exact 5-act laboratory mockup scenario from SiteTwin AI contract:
  00:00–00:05  Base inventory: 3 books (pallets) + 2 bottles (rebar)
  00:05–00:12  Worker enters doorway (KPP) in bright lime cap -> late recorded
  00:12–00:25  Transfers 1 book from Warehouse #1 to work zone -> pallets 3 -> 2
  00:25–00:35  Removes cap + pulls out phone -> double safety & idle alert
  00:35–00:48  Carries 1 book past doorway (KPP line) -> theft alarm (-8 000 KGS)
  00:48–00:50  Alarm hold + perimeter lock

Run anytime to reset the built-in preview before replacing with Xiaomi Mi 12T raw_cam.mp4.
"""

from __future__ import annotations

import json
import math
from pathlib import Path


def lerp(a: float, b: float, t: float) -> float:
    t = max(0.0, min(1.0, t))
    return a + (b - a) * t


def build_timeline() -> dict:
    roi_path = Path(__file__).resolve().parent / "roi_config.json"
    roi = json.loads(roi_path.read_text(encoding="utf-8"))

    duration = 50.0
    hz = 5.0
    total = int(duration * hz) + 1
    frames = []

    # Fixed bottle (rebar) slots inside warehouse_2
    bottle_slots = [
        (0.45, 0.17, 0.055, 0.11),
        (0.54, 0.18, 0.055, 0.11),
    ]
    # 3 distinct separated book (pallet) slots inside warehouse_1
    book_slots = [
        (0.11, 0.21, 0.095, 0.085),
        (0.23, 0.22, 0.095, 0.085),
        (0.14, 0.39, 0.095, 0.085),
    ]

    for i in range(total):
        t = round(i / hz, 2)
        jitter_x = 0.0025 * math.sin(t * 7.3)
        jitter_y = 0.002 * math.cos(t * 5.7)

        boxes = []
        # Bottles always present in warehouse_2
        for bi, (bx, by, bw, bh) in enumerate(bottle_slots):
            boxes.append({
                "cls": "bottle",
                "role": "rebar",
                "id": 20 + bi,
                "conf": round(0.87 + 0.03 * math.sin(t * 2 + bi), 2),
                "box": [round(bx + jitter_x * 0.4, 4), round(by, 4), bw, bh],
            })

        person_present = False
        px, py = 0.92, 0.48
        helmet = True
        phone = False
        carrying = False
        theft_alarm = False
        late_recorded = False
        pallets_wh1 = 3
        work_pallets = 0
        loss_kgs = 0
        stage = "1. Базовый учет склада"

        # Book positions
        b0 = list(book_slots[0])
        b1 = list(book_slots[1])
        b2 = list(book_slots[2])

        if t < 5.0:
            stage = "1. Базовый учет склада (3 паллеты, 2 арматуры)"
        elif t < 12.0:
            stage = "2. Проход через КПП → опоздание +18 мин"
            person_present = True
            p = (t - 5.0) / 7.0
            px = lerp(0.91, 0.56, p)
            py = lerp(0.49, 0.44, p)
            late_recorded = t >= 7.2
            loss_kgs = 1800 if late_recorded else 0
        elif t < 25.0:
            stage = "3. Перенос паллеты (book) со склада на кладку"
            person_present = True
            late_recorded = True
            loss_kgs = 1800
            if t < 16.5:
                p = (t - 12.0) / 4.5
                px = lerp(0.56, 0.24, p)
                py = lerp(0.44, 0.43, p)
            elif t < 22.5:
                p = (t - 16.5) / 6.0
                px = lerp(0.24, 0.51, p)
                py = lerp(0.43, 0.70, p)
                carrying = True
                b2[0] = px - 0.045
                b2[1] = py + 0.015
                # Debounced drop 3 -> 2 after leaving warehouse_1
                pallets_wh1 = 2 if t >= 19.2 else 3
                work_pallets = 1 if t >= 22.0 else 0
            else:
                px, py = 0.52, 0.70
                b2 = [0.46, 0.72, 0.095, 0.085]
                pallets_wh1 = 2
                work_pallets = 1
        elif t < 35.0:
            stage = "4. Двойной алерт: снята кепка + телефон в руках!"
            person_present = True
            late_recorded = True
            pallets_wh1 = 2
            work_pallets = 1
            b2 = [0.46, 0.72, 0.095, 0.085]
            px = 0.53 + 0.012 * math.sin((t - 25.0) * 1.1)
            py = 0.68
            helmet = t < 26.2
            phone = t >= 27.4
            loss_kgs = 1800 + int(max(0.0, t - 26.2) * 320)
        elif t < 48.0:
            stage = "5. ТРЕВОГА: вынос паллеты за линию КПП!"
            person_present = True
            late_recorded = True
            helmet = False
            b2 = [0.46, 0.72, 0.095, 0.085]
            work_pallets = 1
            if t < 39.2:
                p = (t - 35.0) / 4.2
                px = lerp(0.53, 0.27, p)
                py = lerp(0.68, 0.30, p)
                pallets_wh1 = 2
                loss_kgs = 4600
            else:
                p = (t - 39.2) / 8.8
                px = lerp(0.27, 0.89, p)
                py = lerp(0.30, 0.48, p)
                carrying = True
                b1[0] = px - 0.04
                b1[1] = py + 0.02
                pallets_wh1 = 1 if t >= 41.2 else 2
                theft_alarm = t >= 45.2
                loss_kgs = 4600 + (8000 if theft_alarm else 0)
        else:
            stage = "5. Периметр заблокирован — пуш отправлен прорабу"
            person_present = True
            late_recorded = True
            helmet = False
            carrying = True
            theft_alarm = True
            px, py = 0.89, 0.48
            b1 = [0.85, 0.50, 0.095, 0.085]
            b2 = [0.46, 0.72, 0.095, 0.085]
            pallets_wh1 = 1
            work_pallets = 1
            loss_kgs = 12600

        for ki, bk in enumerate((b0, b1, b2)):
            boxes.append({
                "cls": "book",
                "role": "pallet",
                "id": 10 + ki,
                "conf": round(0.90 + 0.04 * math.cos(t * 1.9 + ki), 2),
                "stolen": theft_alarm and ki == 1,
                "box": [round(bk[0] + jitter_x * 0.5, 4), round(bk[1] + jitter_y * 0.5, 4), bk[2], bk[3]],
            })

        head_pt = None
        if person_present:
            pw, ph = 0.11, 0.22
            boxes.append({
                "cls": "person",
                "role": "worker",
                "id": 1,
                "conf": round(0.95 + 0.02 * math.sin(t * 3.1), 2),
                "helmet": helmet,
                "hsv_ratio": round(0.34 if helmet else 0.01, 2),
                "box": [round(px - pw / 2 + jitter_x, 4), round(py - ph / 2 + jitter_y, 4), pw, ph],
            })
            head_pt = [round(px + jitter_x, 4), round(py - ph * 0.30 + jitter_y, 4)]

        if phone:
            boxes.append({
                "cls": "cell phone",
                "role": "phone",
                "id": 31,
                "conf": round(0.83 + 0.04 * math.sin(t * 4.0), 2),
                "box": [round(px + 0.02, 4), round(py - 0.01, 4), 0.038, 0.055],
            })

        # Map normalized camera coords to 3D twin coords cleanly
        wx = round(lerp(-10.2, 17.5, max(0.0, min(1.0, (px - 0.12) / 0.80))), 2)
        wz = round(lerp(-6.5, 5.2, max(0.0, min(1.0, (py - 0.18) / 0.62))), 2)

        frames.append({
            "t": t,
            "stage": stage,
            "pallets": pallets_wh1,
            "rebar": 2,
            "work_pallets": work_pallets,
            "person_present": person_present,
            "worker_x": wx,
            "worker_z": wz,
            "helmet": helmet,
            "phone": phone,
            "carrying": carrying,
            "theft_alarm": theft_alarm,
            "late_recorded": late_recorded,
            "loss_kgs": loss_kgs,
            "head_pt": head_pt,
            "boxes": boxes,
        })

    events = [
        {
            "t": 7.2,
            "id": "CV-01",
            "severity": "medium",
            "zone": "gate_kpp",
            "x": 11.5,
            "z": -2.5,
            "title": "Проход КПП (опоздание)",
            "summary": "Бакыт пересек линию КПП в салатовой кепке — фиксация опоздания (+18 мин).",
        },
        {
            "t": 19.2,
            "id": "CV-02",
            "severity": "low",
            "zone": "warehouse_1",
            "x": -11.5,
            "z": -7.5,
            "title": "Склад №1: 3 → 2 паллеты",
            "summary": "ByteTrack + debounce 1.2с: паллета (book) перенесена в зону кладки.",
        },
        {
            "t": 26.2,
            "id": "CV-03",
            "severity": "high",
            "zone": "site_work",
            "x": 5.2,
            "z": 2.2,
            "title": "Двойной алерт: без каски + телефон",
            "summary": "yolo11n-pose (голова) + HSV = 1% (кепка снята) и детекция cell phone.",
        },
        {
            "t": 45.2,
            "id": "CV-04",
            "severity": "critical",
            "zone": "gate_kpp",
            "x": 17.2,
            "z": -2.6,
            "title": "ТРЕВОГА: хищение за КПП!",
            "summary": "Вынос паллеты (book) за линию двери! Убыток 8 000 сом.",
        },
    ]

    return {
        "source": "mockup_preview",
        "models": ["yolo11m + ByteTrack", "yolo11n-pose + HSV"],
        "cap_preset": "lime",
        "duration_sec": duration,
        "invoice": {"pallets": 3, "rebar_bundles": 2},
        "class_mapping": [
            {"item": "Книги (3 шт.)", "coco": "book", "role": "Паллеты газоблока"},
            {"item": "Бутылки (2 шт.)", "coco": "bottle", "role": "Связки арматуры"},
            {"item": "Смартфон", "coco": "cell phone", "role": "Простой / дисциплина"},
            {"item": "Салатовая кепка", "coco": "pose + HSV", "role": "Строительная каска"},
        ],
        "zones": roi["zones"],
        "kpp_line": roi["kpp_line"],
        "events": events,
        "frames": frames,
    }


def main() -> None:
    out = Path(__file__).resolve().parents[1] / "backend" / "data" / "cv_timeline.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    data = build_timeline()
    out.write_text(json.dumps(data, ensure_ascii=False), encoding="utf-8")
    size_kb = out.stat().st_size / 1024.0
    print(f"[OK] Generated {out} ({len(data['frames'])} frames, {size_kb:.1f} KB)")


if __name__ == "__main__":
    main()
