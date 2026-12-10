"""Bake one service day's timetable for the scene into a self-contained JSON bundle.

    python build_day.py [YYYYMMDD ...]      (default: today and tomorrow, Europe/Amsterdam)

Output data/out/day-YYYYMMDD.json (also copied to web/public/data/ for local dev):
  date:     "YYYYMMDD"
  geo:      lat/lon -> scene fit (same as transit.json)
  shapes:   [[x0, z0, x1, z1, ...], ...]  first to last point inside the scene (+ margin), 0.1 m
  routes:   {route_id: {n, t, a}}
  heads:    [headsign, ...]
  trips:    {trip_id: [route_id, direction, shape_idx, head_idx, [s0, arr0, dep0, s1, arr1, dep1, ...], [stop0, stop1, ...]]}
              s = metres along the shape, times = seconds after local midnight of `date`.
              A trip that enters/leaves the scene starts/ends with the stop just outside it,
              at s < 0 / s > shape length (approximate: straight-line distance to the shape end).
              (trips of the previous service day that run past midnight are included, shifted -24 h)
              Buses, trams and trains. stop_k indexes `stops`, one per (s, arr, dep).
  stops:    [[name, x, z] or [name, x, z, platform], ...]  scene metres, rounded to 1 m
  trains:   {train_number: [trip_id, ...]}  for matching NS positions (train number) to a trip
  rail:     [shape_idx, ...]  train shapes for snapping NS positions without a matching trip

Needs data/raw/gtfs/gtfs-nl.zip (downloaded by build_transit.py or `--download`).
"""
import json
import shutil
import sys
import zipfile
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

import numpy as np
import requests
from pyproj import Transformer

from build_transit import MARGIN, ZIP, clip_shape, geo_fit, rows
from config import BBOX, GTFS_STATIC, OUT_DATA, OX, OY, ROOT, SUFFIX

OUT = ROOT / "data" / f"out{SUFFIX}"
STOP_SNAP = 150.0   # a stop farther than this from its trip's (clipped) shape is outside the scene
to_rd = Transformer.from_crs(4326, 28992, always_xy=True)


def secs(t: str) -> int:
    h, m, s = t.split(":")
    return int(h) * 3600 + int(m) * 60 + int(s)


def project_stops(line: np.ndarray, pts: np.ndarray):
    """Monotonic projection of ordered stop points onto a polyline.
    Returns (s, d) arrays; s never decreases, so loops don't send a bus backwards."""
    a, b = line[:-1], line[1:]
    seg = b - a
    L2 = np.maximum((seg ** 2).sum(1), 1e-9)
    cum = np.concatenate([[0], np.cumsum(np.sqrt(L2))])
    out_s, out_d, k0 = [], [], 0
    for p in pts:
        u = np.clip(((p - a) * seg).sum(1) / L2, 0, 1)
        proj = a + seg * u[:, None]
        d = np.sqrt(((proj - p) ** 2).sum(1))
        d[:k0] = np.inf
        dmin = d.min()
        # earliest segment that is (nearly) as close as the best: avoids skipping ahead on loops
        k = int(np.argmax(d <= max(30.0, dmin * 1.5)))
        s = cum[k] + u[k] * np.sqrt(L2[k])
        if out_s and s < out_s[-1]:
            s = out_s[-1]
        out_s.append(s)
        out_d.append(d[k])
        k0 = k
    return np.array(out_s), np.array(out_d)


def build(day: date, z: zipfile.ZipFile, cache: dict):
    ymd = day.strftime("%Y%m%d")
    prev = (day - timedelta(days=1)).strftime("%Y%m%d")
    svc_today, svc_prev = set(), set()
    for r in cache["calendar"]:
        if r["exception_type"] == "1":
            if r["date"] == ymd:
                svc_today.add(r["service_id"])
            elif r["date"] == prev:
                svc_prev.add(r["service_id"])
    if not svc_today:
        print(f"{ymd}: no service in this GTFS (outside its validity window?)")
        return None

    routes = cache["routes"]
    trips = {}
    for t in cache["trips"]:
        sid = t["service_id"]
        shift = 0 if sid in svc_today else (-86400 if sid in svc_prev else None)
        if shift is None or t["shape_id"] not in cache["shape_pts"]:
            continue
        trips[t["trip_id"]] = (t, shift)

    # stop_times for the candidate trips (cached across days: the big scan happens once)
    st = cache["stop_times"]

    shapes, shape_idx, by_content = [], {}, {}
    shape_np = {}

    def shape_index(shape_id):
        if shape_id in shape_idx:
            return shape_idx[shape_id]
        flat = clip_shape(cache["shape_pts"][shape_id], *BBOX, span=True)
        if flat is None:
            shape_idx[shape_id] = None
            return None
        key = tuple(flat)
        if key not in by_content:
            by_content[key] = len(shapes)
            shapes.append(flat)
            shape_np[by_content[key]] = np.asarray(flat).reshape(-1, 2)
        shape_idx[shape_id] = by_content[key]
        return by_content[key]

    heads, head_idx = [], {}
    stops_out, stop_idx = [], {}
    stops_info = cache["stops_info"]

    def stop_index(stop_id):
        if stop_id not in stop_idx:
            name, pc = stops_info[stop_id]
            x, z = stops_xy[stop_id]
            stop_idx[stop_id] = len(stops_out)
            stops_out.append([name, round(x), round(z)] + ([pc] if pc else []))
        return stop_idx[stop_id]

    out_trips, used_routes, rail_use = {}, set(), Counter()
    train_nr = defaultdict(list)
    # realtime key (operating day:DataOwner:line:journey, as in KV6 / OVapi vehicle ids) -> trip_id
    rt = {}
    opday, opday_prev = day.isoformat(), (day - timedelta(days=1)).isoformat()
    stops_xy = cache["stops_xy"]
    for tid, (t, shift) in trips.items():
        rtype = routes[t["route_id"]]["route_type"]
        if rtype == "2":
            rail_use[(t["route_id"], t["direction_id"], t["shape_id"])] += 1
        if rtype not in ("0", "2", "3") or tid not in st:
            continue
        times = st[tid]
        if shift and times[-1][2] + shift < 0:
            continue  # yesterday's trip that ended before midnight
        si = shape_index(t["shape_id"])
        if si is None:
            continue
        pts = np.array([stops_xy.get(x[0], (np.nan, np.nan)) for x in times])
        ok = ~np.isnan(pts[:, 0])
        if ok.sum() < 2:
            continue
        times = [x for x, o in zip(times, ok) if o]
        pts = pts[ok]
        s, d = project_stops(shape_np[si], pts)
        idx = [i for i in range(len(times)) if d[i] < STOP_SNAP]
        if not idx:
            continue
        # Safety net: split where the bus "stands" at one spot for minutes (or across dropped
        # stops) and keep the run that covers the most distance.
        runs = [[idx[0]]]
        for i in idx[1:]:
            j = runs[-1][-1]
            if s[i] - s[j] < 20 and (i != j + 1 or times[i][1] - times[j][2] > 240):
                runs.append([i])
            else:
                runs[-1].append(i)
        run = max(runs, key=lambda r: s[r[-1]] - s[r[0]])
        if s[run[-1]] - s[run[0]] < 100 and not (run[0] > 0 or run[-1] < len(times) - 1):
            continue
        line = shape_np[si]
        L = float(np.hypot(*np.diff(line, axis=0).T).sum())
        flat, sidx = [], []
        # The stop just before the trip enters the shape (and just after it leaves) gets an
        # s outside [0, L], so the client knows when it enters/leaves the scene.
        if run[0] > 0:
            k = run[0] - 1
            stop, arr, dep = times[k]
            flat += [-int(round(np.hypot(*(pts[k] - line[0])))), arr + shift, dep + shift]
            sidx.append(stop_index(stop))
        for i in run:
            stop, arr, dep = times[i]
            flat += [int(round(s[i])), arr + shift, dep + shift]
            sidx.append(stop_index(stop))
        if run[-1] < len(times) - 1:
            k = run[-1] + 1
            stop, arr, dep = times[k]
            flat += [int(round(L + np.hypot(*(pts[k] - line[-1])))), arr + shift, dep + shift]
            sidx.append(stop_index(stop))
        if len(flat) < 6:
            continue
        hs = t["trip_headsign"]
        if hs not in head_idx:
            head_idx[hs] = len(heads)
            heads.append(hs)
        out_trips[tid] = [t["route_id"], int(t["direction_id"] or 0), si, head_idx[hs], flat, sidx]
        used_routes.add(t["route_id"])
        if rtype == "2" and t["trip_short_name"]:
            train_nr[t["trip_short_name"]].append(tid)
        elif t.get("realtime_trip_id"):
            rt[f"{opday_prev if shift else opday}:{t['realtime_trip_id']}"] = tid

    # trains: most used shape per route direction, for snapping NS positions
    best = {}
    for (rid, d, sh), n in rail_use.items():
        if n > best.get((rid, d), (None, 0))[1]:
            best[(rid, d)] = (sh, n)
    rail = sorted({i for (sh, _) in best.values() if (i := shape_index(sh)) is not None})
    used_routes |= {rid for (rid, _) in best}

    bundle = {
        "date": ymd,
        "geo": cache["geo"],
        "shapes": shapes,
        "routes": {rid: {"n": routes[rid]["route_short_name"], "t": int(routes[rid]["route_type"]),
                         "a": routes[rid]["agency_id"]} for rid in sorted(used_routes)},
        "heads": heads,
        "trips": out_trips,
        "stops": stops_out,
        "trains": dict(train_nr),
        "rt": rt,
        "rail": rail,
    }
    OUT.mkdir(parents=True, exist_ok=True)
    path = OUT / f"day-{ymd}.json"
    path.write_text(json.dumps(bundle, separators=(",", ":"), ensure_ascii=False))
    OUT_DATA.mkdir(parents=True, exist_ok=True)
    shutil.copy(path, OUT_DATA / path.name)
    modes = Counter(routes[v[0]]["route_type"] for v in out_trips.values())
    print(f"{ymd}: {len(out_trips)} trips {dict(modes)}, {len(shapes)} shapes, {len(rail)} rail "
          f"-> {path.stat().st_size // 1024} KB")
    return path


def load(z: zipfile.ZipFile):
    """One pass over the big GTFS files, keeping only what touches the scene."""
    xmin, ymin, xmax, ymax = BBOX
    from_rd = Transformer.from_crs(28992, 4326, always_xy=True)
    lons, lats = from_rd.transform([xmin - MARGIN, xmax + MARGIN], [ymin - MARGIN, ymax + MARGIN])
    lon0, lon1, lat0, lat1 = min(lons), max(lons), min(lats), max(lats)

    print("shapes.txt ...")
    pts, touching = defaultdict(list), set()
    for r in rows(z, "shapes.txt"):
        lat, lon = float(r["shape_pt_lat"]), float(r["shape_pt_lon"])
        pts[r["shape_id"]].append((int(r["shape_pt_sequence"]), lon, lat))
        if lat0 <= lat <= lat1 and lon0 <= lon <= lon1:
            touching.add(r["shape_id"])
    shape_pts = {k: v for k, v in pts.items() if k in touching}

    print("stops.txt ...")
    # all stops: a trip's first stop outside the scene can be far away (express lines)
    ids, lons_, lats_, stops_info = [], [], [], {}
    for r in rows(z, "stops.txt"):
        if r["stop_lat"]:
            ids.append(r["stop_id"]); lons_.append(float(r["stop_lon"])); lats_.append(float(r["stop_lat"]))
            stops_info[r["stop_id"]] = (r["stop_name"], r.get("platform_code") or "")
    sx, sy = to_rd.transform(lons_, lats_)
    stops_xy = {k: (x - OX, -(y - OY)) for k, x, y in zip(ids, sx, sy)}

    print("trips.txt ...")
    trips = [t for t in rows(z, "trips.txt") if t["shape_id"] in shape_pts]
    wanted = {t["trip_id"] for t in trips}

    print("stop_times.txt (the big one) ...")
    st = defaultdict(list)
    for r in rows(z, "stop_times.txt"):
        tid = r["trip_id"]
        if tid in wanted:
            st[tid].append((int(r["stop_sequence"]), r["stop_id"],
                            secs(r["arrival_time"] or r["departure_time"]),
                            secs(r["departure_time"] or r["arrival_time"])))
    stop_times = {k: [(s, a, d) for _, s, a, d in sorted(v)] for k, v in st.items()}

    return {
        "shape_pts": shape_pts, "stops_xy": stops_xy, "stops_info": stops_info, "trips": trips, "stop_times": stop_times,
        "routes": {r["route_id"]: r for r in rows(z, "routes.txt")},
        "calendar": list(rows(z, "calendar_dates.txt")),
        "geo": geo_fit(),
    }


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    if "--download" in sys.argv or not ZIP.exists():
        ZIP.parent.mkdir(parents=True, exist_ok=True)
        print("downloading GTFS ...")
        with requests.get(GTFS_STATIC, stream=True, timeout=900) as r:
            r.raise_for_status()
            with open(ZIP, "wb") as f:
                for chunk in r.iter_content(1 << 20):
                    f.write(chunk)
    today = datetime.now(ZoneInfo("Europe/Amsterdam")).date()
    days = [datetime.strptime(a, "%Y%m%d").date() for a in args] or [today, today + timedelta(days=1)]
    z = zipfile.ZipFile(ZIP)
    cache = load(z)
    for d in days:
        build(d, z, cache)


if __name__ == "__main__":
    main()
