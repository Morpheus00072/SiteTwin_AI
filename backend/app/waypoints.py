from __future__ import annotations

import heapq
import math
from typing import Dict, List, Tuple

Point = Tuple[float, float]

# 19-node navigation graph covering outdoor walkways + interior rooms
# (Warehouse #1 covered hangar & Bytovka foreman office).
WAYPOINTS: Dict[str, Point] = {
    "gate_outside": (17.8, -2.6),    # Perimeter exit (theft trigger line)
    "gate_kpp": (11.2, -2.5),        # Inside KPP guard checkpoint
    "road_east": (7.2, -2.5),        # Unloading apron east
    "unload_pad": (4.5, -2.6),       # Next to KamAZ unloading area
    "road_center": (0.8, -3.2),      # Central walkway north of crane
    "wh2_front": (1.5, -8.3),        # Warehouse #2 (rebar racks)
    "road_west": (-5.8, -3.2),       # Junction near Warehouse #1
    "wh1_front": (-8.5, -3.2),       # Approach to Warehouse #1 hangar
    "wh1_door": (-11.4, -3.4),       # Threshold right outside roll-up door
    "wh1_inside": (-11.4, -5.8),     # INSIDE Warehouse #1 covered room (CAM-02)
    "wh1_deep": (-13.2, -7.2),       # Deeper interior aisle of Warehouse #1
    "crane_east": (2.2, 0.8),        # East of crane hazard circle
    "crane_op": (0.4, 1.9),          # Crane mast operator spot
    "crane_west": (-6.4, 1.8),       # West walkway between crane & bytovka
    "site_entry": (2.5, 4.2),        # Entrance to brickwork construction site
    "site_work": (5.2, 2.2),         # Active masonry zone (front side)
    "bytovka_front": (-7.2, 5.2),    # Walkway outside bytovka office
    "bytovka_door": (-9.2, 5.3),     # Front door threshold of bytovka
    "bytovka_inside": (-10.8, 7.6),  # INSIDE Bytovka foreman room (CAM-04)
    "smoke_corner": (-5.8, 11.4),    # South corner leading behind bytovka
    "smoke_zone": (-8.5, 12.0),      # Blind spot behind bytovka
}

EDGES: List[Tuple[str, str]] = [
    ("gate_outside", "gate_kpp"),
    ("gate_kpp", "road_east"),
    ("road_east", "unload_pad"),
    ("road_east", "crane_east"),
    ("unload_pad", "road_center"),
    ("unload_pad", "crane_east"),
    ("road_center", "wh2_front"),
    ("road_center", "road_west"),
    ("road_center", "crane_east"),
    ("road_west", "wh1_front"),
    ("road_west", "crane_west"),
    ("wh1_front", "wh1_door"),
    ("wh1_door", "wh1_inside"),
    ("wh1_inside", "wh1_deep"),
    ("crane_east", "crane_op"),
    ("crane_east", "site_work"),
    ("crane_east", "site_entry"),
    ("site_work", "site_entry"),
    ("crane_op", "site_entry"),
    ("crane_west", "bytovka_front"),
    ("site_entry", "bytovka_front"),
    ("bytovka_front", "bytovka_door"),
    ("bytovka_door", "bytovka_inside"),
    ("bytovka_front", "smoke_corner"),
    ("smoke_corner", "smoke_zone"),
]

ZONE_TO_NODE: Dict[str, str] = {
    "gate_outside": "gate_outside",
    "gate_kpp": "gate_kpp",
    "unload_pad": "unload_pad",
    "warehouse_1": "wh1_inside",
    "warehouse_1_front": "wh1_door",
    "warehouse_2": "wh2_front",
    "crane_base": "crane_op",
    "site_work": "site_work",
    "site_entry": "site_entry",
    "bytovka": "bytovka_inside",
    "bytovka_front": "bytovka_front",
    "smoke_zone": "smoke_zone",
    "patrol_center": "road_center",
}

# Room interior bounding boxes (match assets.ts geometry 1:1)
WH1_BOUNDS = (-16.1, -6.9, -10.5, -4.4)  # xmin, xmax, zmin, zmax
BYTOVKA_BOUNDS = (-15.0, -8.0, 6.0, 9.1)


def is_inside_warehouse(x: float, z: float) -> bool:
    x0, x1, z0, z1 = WH1_BOUNDS
    return x0 <= x <= x1 and z0 <= z <= z1


def is_inside_bytovka(x: float, z: float) -> bool:
    x0, x1, z0, z1 = BYTOVKA_BOUNDS
    return x0 <= x <= x1 and z0 <= z <= z1


def camera_for_zone(zone: str, x: float = 0.0, z: float = 0.0) -> str:
    if zone in {"warehouse_1", "warehouse_1_front"} or is_inside_warehouse(x, z):
        return "cam2"
    if zone in {"gate_kpp", "gate_outside", "unload_pad", "warehouse_2"} or x >= 9.5:
        return "cam1"
    if zone in {"smoke_zone", "bytovka", "bytovka_front"} or (x <= -4.5 and z >= 5.0):
        return "cam4"
    return "cam3"


def _build_adj() -> Dict[str, List[Tuple[str, float]]]:
    adj: Dict[str, List[Tuple[str, float]]] = {k: [] for k in WAYPOINTS}
    for a, b in EDGES:
        ax, az = WAYPOINTS[a]
        bx, bz = WAYPOINTS[b]
        w = math.hypot(bx - ax, bz - az)
        adj[a].append((b, w))
        adj[b].append((a, w))
    return adj


ADJ = _build_adj()


def nearest_node(x: float, z: float) -> str:
    return min(
        WAYPOINTS.keys(),
        key=lambda k: (WAYPOINTS[k][0] - x) ** 2 + (WAYPOINTS[k][1] - z) ** 2,
    )


def find_path(
    start: Point,
    goal: Point,
    *,
    warehouse_open: bool = True,
    kpp_locked: bool = False,
) -> List[Point]:
    """Return a smooth waypoint polyline from start to goal respecting locked doors."""
    # Prevent direct shortcut through room walls
    same_room = (is_inside_warehouse(*start) == is_inside_warehouse(*goal)) and (
        is_inside_bytovka(*start) == is_inside_bytovka(*goal)
    )
    if same_room and math.hypot(goal[0] - start[0], goal[1] - start[1]) < 3.4:
        if not (kpp_locked and start[0] < 10.6 <= goal[0]):
            return [goal]

    s_node = nearest_node(*start)
    g_node = nearest_node(*goal)
    if s_node == g_node:
        return [goal]

    dist: Dict[str, float] = {s_node: 0.0}
    prev: Dict[str, str] = {}
    pq: List[Tuple[float, str]] = [(0.0, s_node)]

    while pq:
        d, u = heapq.heappop(pq)
        if u == g_node:
            break
        if d > dist.get(u, float("inf")):
            continue
        for v, w in ADJ[u]:
            # Block roll-up warehouse door edge if closed/locked
            if not warehouse_open and {u, v} == {"wh1_door", "wh1_inside"}:
                continue
            # Block perimeter exit edge if KPP is locked down
            if kpp_locked and {u, v} == {"gate_kpp", "gate_outside"}:
                continue
            nd = d + w
            if nd < dist.get(v, float("inf")):
                dist[v] = nd
                prev[v] = u
                heapq.heappush(pq, (nd, v))

    if g_node not in prev:
        # Door blocked — walk up to the door threshold if trying to pass through
        if not warehouse_open and is_inside_warehouse(*goal) and not is_inside_warehouse(*start):
            return find_path(start, WAYPOINTS["wh1_door"], warehouse_open=True, kpp_locked=kpp_locked)
        if kpp_locked and goal[0] >= 12.0 and start[0] < 12.0:
            return find_path(start, WAYPOINTS["gate_kpp"], warehouse_open=warehouse_open, kpp_locked=False)
        return []

    nodes: List[str] = []
    cur: str | None = g_node
    while cur is not None:
        nodes.append(cur)
        cur = prev.get(cur)
    nodes.reverse()

    pts = [WAYPOINTS[n] for n in nodes]
    if len(pts) > 1 and math.hypot(pts[0][0] - start[0], pts[0][1] - start[1]) < 1.1:
        pts = pts[1:]
    if math.hypot(pts[-1][0] - goal[0], pts[-1][1] - goal[1]) > 0.35:
        pts.append(goal)
    return pts


def zone_point(zone: str, offset: Point = (0.0, 0.0)) -> Point:
    node = ZONE_TO_NODE.get(zone, "road_center")
    bx, bz = WAYPOINTS[node]
    return (bx + offset[0], bz + offset[1])


def clamp_direct_move(
    cur_x: float,
    cur_z: float,
    next_x: float,
    next_z: float,
    *,
    warehouse_open: bool,
    kpp_locked: bool,
) -> Point:
    """Keep manual WASD walking inside site bounds and blocked by closed doors."""
    nx = max(-18.2, min(19.0, next_x))
    nz = max(-13.4, min(13.6, next_z))

    # Warehouse #1 locked roll-up door blocks crossing between inside & outside
    was_wh = is_inside_warehouse(cur_x, cur_z)
    now_wh = is_inside_warehouse(nx, nz)
    if was_wh != now_wh:
        in_doorway_x = -13.1 <= nx <= -9.7
        if (not warehouse_open) or (not in_doorway_x) or (cur_z < -9.8 or nz < -9.8):
            nx, nz = cur_x, cur_z

    # KPP lockdown blocks leaving past barrier line
    if kpp_locked and cur_x <= 12.4 and nx > 12.4:
        nx = 12.4

    # Bytovka solid walls (only open at north door x in [-10.2, -8.2], z around 6.0)
    was_b = is_inside_bytovka(cur_x, cur_z)
    now_b = is_inside_bytovka(nx, nz)
    if was_b != now_b:
        in_b_door = -10.3 <= nx <= -8.1 and (cur_z <= 6.5 or nz <= 6.5)
        if not in_b_door:
            nx, nz = cur_x, cur_z

    return (round(nx, 2), round(nz, 2))
