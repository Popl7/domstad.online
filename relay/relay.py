"""Domstad.online relay: NDOV realtime -> vehicles.json, every few seconds.

Subscribes to the NDOV best-effort ZeroMQ streams (KV6 bus/tram positions, KV17 cancellations,
NS GPS train positions, DVS departure boards of the scene's stations), adds OVapi GTFS-realtime every 2 minutes for operators KV6 misses
(Keolis), keeps what is in the scene and writes vehicles.json, in the format the Worker writes:

    python relay/relay.py --local          # test: http://localhost:8788/vehicles.json (+ day-*.json)
    python relay/relay.py                  # production: writes to R2 (R2_* environment variables)

While the relay's file is fresh, the Worker cron leaves vehicles.json alone; when the relay stops,
the cron takes over again within a minute. NDOV best-effort data is CC0, fair use: one connection
per stream, so run one relay at a time.
"""
from __future__ import annotations

import argparse
import datetime as dt
import gzip
import http.server
import json
import math
import os
import re
import sys
import threading
import time
import xml.etree.ElementTree as ET
from pathlib import Path
from zoneinfo import ZoneInfo

import requests
import zmq

ROOT = Path(__file__).resolve().parent.parent
AMS = ZoneInfo('Europe/Amsterdam')
NDOV = 'tcp://pubsub.besteffort.ndovloket.nl'
BISON_PORT, INFOPLUS_PORT = 7658, 7664
OWNERS = ['CXX', 'QBUZZ', 'KEOLIS', 'ARR', 'IVU']  # IVU = U-OV sneltram (silent so far)
NS_ENVELOPE = '/RIG/NStreinpositiesInterface5'
DVS_ENVELOPE = '/RIG/InfoPlusDVSInterface4'  # NS departure boards: live times, platforms, cut routes
# DVS station codes of the stations in the scene (Maliebaan has no regular trains)
DVS_STATIONS = {'UT', 'UTO', 'UTZL', 'UTVR', 'UTLN'}
# DVS change codes understood so far; any other is logged once with its cause, to learn what it means
DVS_KNOWN = {'10': 'delay', '20': 'platform', '22': 'platform', '32': 'route cut', '34': 'route cut',
             '50': 'replacement bus', '51': 'replacement bus'}
DVS_AHEAD_S = 5400   # keep departures up to this far ahead
DVS_GONE_S = 600     # and this long after they left
OVAPI = 'https://gtfs.ovapi.nl/nl/vehiclePositions.pb'
DAY_BASE = 'https://data.domstad.online'
UA = 'domstad-live relay (hobby 3D transit map; https://domstad.online)'
WRANGLER = ROOT / 'worker/wrangler.jsonc'

WRITE_S = 5          # write vehicles.json this often
OV_EVERY_S = 120     # OVapi answers 429 to anything faster
FORGET_S = 120       # drop a vehicle not heard from for this long
MAX_FIX_AGE_S = 300  # ignore OVapi fixes older than this
KV6_FRESH_S = 60     # a vehicle KV6 sent within this long counts as covered by KV6 (it sends every ~15 s)
NS_FIX_AGE_S = 180   # the NS stream keeps repeating parked trains with an old GPS time: skip those
SILENT_S = 120       # reconnect a ZeroMQ stream that has been silent this long


def log(*a):
    print(time.strftime('%H:%M:%S'), *a, flush=True)


# ---- geometry ------------------------------------------------------------------------------------

def rd_to_wgs84(x: float, y: float) -> tuple[float, float]:
    """RD New (EPSG:28992) -> WGS84 lat, lon. Standard polynomial approximation (< 1 m)."""
    dx, dy = (x - 155000) * 1e-5, (y - 463000) * 1e-5
    n = (3235.65389 * dy - 32.58297 * dx ** 2 - 0.2475 * dy ** 2 - 0.84978 * dx ** 2 * dy
         - 0.0655 * dy ** 3 - 0.01709 * dx ** 2 * dy ** 2 - 0.00738 * dx + 0.0053 * dx ** 4
         - 0.00039 * dx ** 2 * dy ** 3 + 0.00033 * dx ** 4 * dy - 0.00012 * dx * dy)
    e = (5260.52916 * dx + 105.94684 * dx * dy + 2.45656 * dx * dy ** 2 - 0.81885 * dx ** 3
         + 0.05594 * dx * dy ** 3 - 0.05607 * dx ** 3 * dy + 0.01199 * dy - 0.00256 * dx ** 3 * dy ** 2
         + 0.00128 * dx * dy ** 4 + 0.00022 * dy ** 2 - 0.00022 * dx ** 2 + 0.00026 * dx ** 5)
    return 52.15517440 + n / 3600, 5.38720621 + e / 3600


def read_bbox(path: Path = WRANGLER) -> str:
    """The scene's lon/lat box plus 400 m, "minLon,minLat,maxLon,maxLat": the Worker's BBOX var, kept only there
    (pipeline/build_transit.py writes it), so the relay and the Worker always drop the same vehicles. The relay's
    server has the whole repository; a changed box arrives with git pull and a restart. Raises when the box is
    missing, not four numbers, or not a box in the Netherlands with min before max (the map is in Dutch RD
    coordinates; lon and lat swapped would empty it)."""
    m = re.search(r'"BBOX":\s*"([^"]+)"', path.read_text())
    if not m:
        raise ValueError(f'no "BBOX" in {path}')
    try:
        lo0, la0, lo1, la1 = map(float, m.group(1).split(','))
    except ValueError:
        raise ValueError(f'BBOX in {path} is not four numbers: {m.group(1)!r}') from None
    if not (lo0 < lo1 and la0 < la1 and 3 <= lo0 and lo1 <= 7.5 and 50.5 <= la0 and la1 <= 54):
        raise ValueError(f'BBOX in {path} is not minLon,minLat,maxLon,maxLat: {m.group(1)!r}')
    return m.group(1)


BBOX = read_bbox()


def make_inbox(bbox: str):
    lo0, la0, lo1, la1 = map(float, bbox.split(','))
    return lambda la, lo: lo0 <= lo <= lo1 and la0 <= la <= la1


# ---- XML helpers (namespaces differ per operator, so match on local names) ------------------------

def local(tag: str) -> str:
    return tag.rsplit('}', 1)[-1]


def kids(el) -> dict[str, str]:
    return {local(c.tag): (c.text or '').strip() for c in el}


def iso(s: str) -> float:
    return dt.datetime.fromisoformat(s.replace('Z', '+00:00')).timestamp()


# ---- OVapi GTFS-realtime (minimal protobuf reader, like worker/src/pb.ts) ---------------------------

def _varint(b: bytes, i: int) -> tuple[int, int]:
    shift = val = 0
    while True:
        c = b[i]; i += 1
        val |= (c & 0x7F) << shift
        if c < 0x80:
            return val, i
        shift += 7


def _fields(b: bytes):
    i = 0
    while i < len(b):
        key, i = _varint(b, i)
        f, wt = key >> 3, key & 7
        if wt == 0:
            v, i = _varint(b, i)
        elif wt == 1:
            v = b[i:i + 8]; i += 8
        elif wt == 2:
            ln, i = _varint(b, i)
            v = b[i:i + ln]; i += ln
        elif wt == 5:
            v = b[i:i + 4]; i += 4
        else:
            raise ValueError(f'wire type {wt}')
        yield f, wt, v


def decode_vehicle_positions(buf: bytes, inbox):
    """FeedMessage -> [{id, la, lo, ts, tr, r, d, l}] for vehicles inside the box."""
    import struct
    out = []
    for f, _, ent in _fields(buf):
        if f != 2:  # entity
            continue
        eid, vp = None, None
        for g, _, v in _fields(ent):
            if g == 1:
                eid = v.decode()
            elif g == 4:
                vp = v
        if vp is None:
            continue
        rec = {'id': eid}
        for g, wt, v in _fields(vp):
            if g == 1:  # trip
                for h, _, w in _fields(v):
                    if h == 1: rec['tr'] = w.decode()
                    elif h == 5: rec['r'] = w.decode()
                    elif h == 6: rec['d'] = w
            elif g == 2:  # position
                for h, hw, w in _fields(v):
                    if h == 1 and hw == 5: rec['la'] = struct.unpack('<f', w)[0]
                    elif h == 2 and hw == 5: rec['lo'] = struct.unpack('<f', w)[0]
            elif g == 5:
                rec['ts'] = v
            elif g == 8:  # vehicle descriptor
                for h, _, w in _fields(v):
                    if h == 2: rec['l'] = w.decode()
        if 'la' in rec and 'lo' in rec and inbox(rec['la'], rec['lo']):
            out.append(rec)
    return out


# ---- relay state ----------------------------------------------------------------------------------

class Relay:
    def __init__(self, inbox, day_source: str):
        self.inbox = inbox
        self.day_source = day_source
        self.lock = threading.Lock()
        self.kv6: dict[str, dict] = {}   # realtime key -> vehicle
        self.ns: dict[str, dict] = {}    # train number -> vehicle
        self.ov: dict[str, dict] = {}    # realtime key -> vehicle (from OVapi)
        self.cancelled: dict[str, float] = {}  # trip_id -> when
        self.dvs: dict[tuple, dict] = {}  # (train number, station, planned departure) -> departure
        self.dvs_codes: set[str] = set()  # unknown change codes already logged
        self.src: dict[str, dict] = {'kv6': {}, 'ns': {}, 'ov': {}, 'dvs': {}}
        self.rt: dict[str, str] = {}
        self.trips: dict[str, list] = {}
        self.day = ''
        self.day_tried = 0.0
        self.ov_next = 0.0
        self.ov_fails = 0
        self.ov_etag: str | None = None
        # OVapi vs KV6, per operator: vehicles OVapi has in the scene, and how many of those KV6 lacks.
        # Summed over each OVapi poll; logged and reset every hour.
        self.ov_cmp: dict[str, list[int]] = {}
        self.ov_cmp_polls = 0
        self.ov_cmp_since = time.time()

    # -- timetable join ---------------------------------------------------------------------------
    def load_day(self):
        ymd = dt.datetime.now(AMS).strftime('%Y%m%d')
        if ymd == self.day or time.time() - self.day_tried < 600:
            return
        self.day_tried = time.time()
        name = f'day-{ymd}.json'
        try:
            if self.day_source.startswith('http'):
                r = requests.get(f'{self.day_source}/{name}', timeout=30, headers={'user-agent': UA})
                r.raise_for_status()
                bundle = r.json()
            else:
                bundle = json.loads((Path(self.day_source) / name).read_text())
        except Exception as e:  # noqa: BLE001
            log(f'! timetable {name}: {e}')
            return
        rt = bundle.get('rt')
        if not rt:
            log(f'! {name} has no "rt" map (built before the relay existed?): vehicles get no trip')
        with self.lock:
            self.rt, self.trips, self.day = rt or {}, bundle['trips'], ymd
        log(f'timetable {name}: {len(self.trips)} trips, {len(self.rt)} realtime ids')

    def join(self, key: str) -> dict:
        tid = self.rt.get(key)
        t = self.trips.get(tid) if tid else None
        return {'tr': tid, 'r': t[0], 'd': t[1]} if t else {}

    # -- NDOV ---------------------------------------------------------------------------------------
    def on_bison(self, env: str, root, recv: float):
        dossier = env.rsplit('/', 1)[-1]
        for block in root:
            if local(block.tag) != dossier:
                continue
            if dossier == 'KV6posinfo':
                for m in block:
                    self.on_kv6(local(m.tag), kids(m), recv)
            elif dossier == 'KV17cvlinfo':
                self.on_kv17(block, recv)

    def on_kv6(self, typ: str, f: dict, recv: float):
        key = f"{f.get('operatingday')}:{f.get('dataownercode')}:{f.get('lineplanningnumber')}:{f.get('journeynumber')}"
        with self.lock:
            if typ == 'END':
                self.kv6.pop(key, None)
                return
            v = self.kv6.get(key)
            try:
                x, y = float(f.get('rd-x', -1)), float(f.get('rd-y', -1))
            except ValueError:
                x = y = -1
            punct = f.get('punctuality')
            if x <= 0 or y <= 0:  # INIT / DELAY / some ARRIVALs: no position
                if v and punct not in (None, ''):
                    v['p'] = int(punct)
                return
            la, lo = rd_to_wgs84(x, y)
            if not self.inbox(la, lo):
                self.kv6.pop(key, None)
                return
            try:
                ts = iso(f['timestamp'])
            except (KeyError, ValueError):
                ts = recv
            if v and ts < v['ts']:
                return
            self.kv6[key] = {
                'id': key, 'src': 'kv6', 'la': round(la, 6), 'lo': round(lo, 6), 'ts': int(ts),
                **self.join(key), 'l': f.get('vehiclenumber') or None,
                'p': int(punct) if punct not in (None, '') else (v or {}).get('p'), 'seen': recv,
            }
            self.src['kv6']['ok'] = int(recv)

    def on_kv17(self, block, recv: float):
        j = next((kids(c) for c in block if local(c.tag) == 'KV17JOURNEY'), None)
        if not j:
            return
        key = f"{j.get('operatingday')}:{j.get('dataownercode')}:{j.get('lineplanningnumber')}:{j.get('journeynumber')}"
        tid = self.rt.get(key)
        if not tid:
            return
        for mut in block:
            if local(mut.tag) != 'KV17MUTATEJOURNEY':
                continue
            tags = {local(c.tag) for c in mut}
            with self.lock:
                if 'CANCEL' in tags:
                    self.cancelled[tid] = recv
                    log(f'cancelled {key} (trip {tid})')
                elif 'RECOVER' in tags:
                    self.cancelled.pop(tid, None)

    def on_ns(self, root, recv: float):
        with self.lock:
            for tl in root.iter():
                if local(tl.tag) != 'TreinLocation':
                    continue
                nr = next((c.text for c in tl if local(c.tag) == 'TreinNummer'), None)
                # one TreinMaterieelDelen per unit (train set), each with its own GPS; in consist order
                parts = [kids(c) for c in tl if local(c.tag) == 'TreinMaterieelDelen']
                parts.sort(key=lambda f: int(f['Materieelvolgnummer']) if f.get('Materieelvolgnummer', '').isdigit() else 99)
                if not nr or not parts:
                    continue
                units = [f['MaterieelDeelNummer'] for f in parts if f.get('MaterieelDeelNummer')]
                # position: the first unit with a usable fix
                for f in parts:
                    try:
                        la, lo, ts = float(f['Latitude']), float(f['Longitude']), iso(f['GpsDatumTijd'])
                        break
                    except (KeyError, ValueError):
                        continue
                else:
                    continue
                if not self.inbox(la, lo) or recv - ts > NS_FIX_AGE_S:
                    self.ns.pop(nr, None)
                    continue

                def num(k):
                    try:
                        return round(float(f[k]))
                    except (KeyError, ValueError):
                        return None
                self.ns[nr] = {'id': f'ns:{nr}', 'src': 'ns', 'la': round(la, 6), 'lo': round(lo, 6), 'ts': int(ts),
                               'l': nr, 'sp': num('Snelheid'), 'b': num('Richting'), 'u': units or None,
                               'seen': recv}
            self.src['ns']['ok'] = int(recv)

    def on_dvs(self, root, recv: float):
        """A departure board message (InfoPlus DVS): one train at one station. Kept for the scene's
        stations: planned and actual departure and platform, a changed end destination, a replacement bus."""
        dvs = next((e for e in root.iter() if local(e.tag) == 'DynamischeVertrekStaat'), None)
        if dvs is None:
            return
        st = next((e for e in dvs if local(e.tag) == 'RitStation'), None)
        station = next((c.text for c in st if local(c.tag) == 'StationCode'), None) if st is not None else None
        train = next((e for e in dvs if local(e.tag) == 'Trein'), None)
        with self.lock:
            self.src['dvs']['ok'] = int(recv)
            if station not in DVS_STATIONS or train is None:
                return

            def by_status(tag: str) -> dict[str, ET.Element]:
                return {e.get('InfoStatus'): e for e in train if local(e.tag) == tag}
            times = {k: iso(e.text) for k, e in by_status('VertrekTijd').items() if e.text}
            nr = next((e.text for e in train if local(e.tag) == 'TreinNummer'), None)
            if not nr or 'Gepland' not in times:  # arrivals only (the train ends here) have no departure
                return
            plat = {k: next((c.text for c in e if local(c.tag) == 'SpoorNummer'), None)
                    for k, e in by_status('TreinVertrekSpoor').items()}
            dest = {k: next((c.text for c in e if local(c.tag) == 'LangeNaam'), None)
                    for k, e in by_status('TreinEindBestemming').items()}
            codes = {k: next((c.text for c in e if local(c.tag) == 'StationCode'), None)
                     for k, e in by_status('TreinEindBestemming').items()}
            changes = [(kids(w).get('WijzigingType'), kids(w).get('WijzigingOorzaakKort'))
                       for w in train if local(w.tag) == 'Wijziging']
            for code, cause in changes:
                if code and code not in DVS_KNOWN and code not in self.dvs_codes:
                    self.dvs_codes.add(code)
                    log(f'DVS change code {code} (unknown) at {station}, train {nr}: cause {cause!r}, '
                        f'status {kids(train).get("TreinStatus")}, soort {kids(train).get("TreinSoort")}')
            a = times.get('Actueel', times['Gepland'])
            d = {'n': nr, 's': station, 'p': int(times['Gepland']), 'a': int(a),
                 'pp': plat.get('Gepland'), 'ap': plat.get('Actueel'),
                 'bus': True if any(c in ('50', '51') for c, _ in changes) else None}
            if codes.get('Actueel') and codes.get('Gepland') and codes['Actueel'] != codes['Gepland']:
                d['de'] = dest.get('Actueel')  # the train now ends here instead
            self.dvs[(nr, station, d['p'])] = {**d, 'seen': recv}

    # -- OVapi (fills in what KV6 misses, e.g. Keolis) ------------------------------------------------
    def poll_ovapi(self):
        now = time.time()
        if now < self.ov_next:
            return
        self.ov_next = now + OV_EVERY_S
        st = self.src['ov']
        headers = {'user-agent': UA, 'accept-encoding': 'identity'}
        if self.ov_etag:
            headers['if-none-match'] = self.ov_etag
        try:
            r = requests.get(OVAPI, headers=headers, timeout=15)
            if r.status_code == 304:
                st.update(ok=int(now), err=None)
                return
            if r.status_code != 200:
                raise RuntimeError(f'HTTP {r.status_code}')
            self.ov_etag = r.headers.get('etag')
            got = decode_vehicle_positions(r.content, self.inbox)
        except Exception as e:  # noqa: BLE001
            self.ov_fails += 1
            self.ov_next = now + min(600, OV_EVERY_S * 2 ** (self.ov_fails - 1))
            st['err'] = str(e)
            log(f'! ovapi: {e}, next try in {self.ov_next - now:.0f} s')
            return
        self.ov_fails = 0
        ov = {}
        for v in got:
            ts = v.get('ts') or int(now)
            if now - ts > MAX_FIX_AGE_S:
                continue
            parts = (v['id'] or '').split(':')  # "2026-12-09:KEOLIS:5350:42282"
            key = ':'.join(parts[:4]) if len(parts) >= 4 else v['id']
            ov[key] = {'id': v['id'], 'src': 'ov', 'la': round(v['la'], 6), 'lo': round(v['lo'], 6), 'ts': ts,
                       'tr': v.get('tr'), 'r': v.get('r'), 'd': v.get('d'), 'l': v.get('l'), 'seen': now}
        with self.lock:
            self.ov = ov
            # which of OVapi's vehicles KV6 doesn't have (fresh): what OVapi still adds
            cmp: dict[str, list[int]] = {}
            for key in ov:
                op = key.split(':')[1] if key.count(':') >= 3 else '?'
                k = self.kv6.get(key)
                c = cmp.setdefault(op, [0, 0])
                c[0] += 1
                c[1] += not (k and now - k['seen'] < KV6_FRESH_S)
        st.update(ok=int(now), err=None, lag=int(now - max((v['ts'] for v in ov.values()), default=now)),
                  only=cmp)  # per operator: [OVapi vehicles in the scene, of which not in KV6]
        self.tally_ov(cmp, now)

    def tally_ov(self, cmp: dict[str, list[int]], now: float):
        for op, (n, only) in cmp.items():
            t = self.ov_cmp.setdefault(op, [0, 0])
            t[0] += n
            t[1] += only
        self.ov_cmp_polls += 1
        if now - self.ov_cmp_since < 3600:
            return
        parts = [f'{op} {only}/{n} ({100 * only / n:.0f}%)' for op, (n, only) in sorted(self.ov_cmp.items()) if n]
        log(f'ovapi-only, last {self.ov_cmp_polls} polls: ' + (', '.join(parts) or 'nothing in the scene'))
        self.ov_cmp, self.ov_cmp_polls, self.ov_cmp_since = {}, 0, now

    # -- output -------------------------------------------------------------------------------------
    def snapshot(self) -> dict:
        now = time.time()
        with self.lock:
            for d in (self.kv6, self.ns):
                for k in [k for k, v in d.items() if now - v['seen'] > FORGET_S]:
                    del d[k]
            for k in [k for k, t in self.cancelled.items() if now - t > 86400]:
                del self.cancelled[k]
            for k in [k for k, d in self.dvs.items() if now - d['a'] > DVS_GONE_S or d['p'] - now > DVS_AHEAD_S]:
                del self.dvs[k]
            departures = [{k: x for k, x in d.items() if k != 'seen' and x is not None} for d in self.dvs.values()]
            merged = dict(self.ov)
            for k, v in self.kv6.items():  # newest fix wins
                if k not in merged or v['ts'] >= merged[k]['ts']:
                    merged[k] = v
            vehicles = [*merged.values(), *self.ns.values()]
            cancelled = sorted(self.cancelled)
            src = json.loads(json.dumps(self.src))
        errors = []
        for name, st in src.items():
            if st.get('err'):
                errors.append(f'{name}: {st["err"]}')
            elif name not in ('ov', 'dvs') and (not st.get('ok') or now - st['ok'] > SILENT_S):
                errors.append(f'{name}: no data for {SILENT_S}+ s')
        ages = [now - v['ts'] for v in self.kv6.values()]
        if ages:
            src['kv6']['lag'] = int(sorted(ages)[len(ages) // 2])
        out_v = [{k: x for k, x in v.items() if k != 'seen' and x is not None} for v in vehicles]
        return {'t': int(now), 'by': 'relay', 'v': out_v, 'x': cancelled, 'd': departures, 'errors': errors, 'src': src}


# ---- sinks ----------------------------------------------------------------------------------------

class LocalSink:
    """Writes data/relay/vehicles.json and serves it (plus web/public/data/day-*.json) with CORS."""

    def __init__(self, port: int):
        self.dir = ROOT / 'data/relay'
        self.dir.mkdir(parents=True, exist_ok=True)
        days = ROOT / 'web/public/data'
        out_dir = self.dir

        class Handler(http.server.SimpleHTTPRequestHandler):
            def translate_path(self, path):
                name = path.split('?', 1)[0].lstrip('/')
                if name.startswith('api/'):
                    name = name[4:]
                return str((out_dir if name == 'vehicles.json' else days) / name)

            def end_headers(self):
                self.send_header('access-control-allow-origin', '*')
                self.send_header('cache-control', 'no-cache')
                super().end_headers()

            def log_message(self, *a):
                pass

        srv = http.server.ThreadingHTTPServer(('127.0.0.1', port), Handler)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        log(f'serving http://localhost:{port}/vehicles.json (and day-*.json from {days})')

    def put(self, body: bytes):
        tmp = self.dir / 'vehicles.json.tmp'
        tmp.write_bytes(body)
        tmp.replace(self.dir / 'vehicles.json')


class R2Sink:
    def __init__(self):
        import boto3
        missing = [k for k in ('R2_ACCOUNT_ID', 'R2_ACCESS_KEY_ID', 'R2_SECRET_ACCESS_KEY') if not os.environ.get(k)]
        if missing:
            sys.exit(f'missing environment variables: {", ".join(missing)}')
        self.bucket = os.environ.get('R2_BUCKET', 'domstad-live-data')
        self.s3 = boto3.client(
            's3', region_name='auto',
            endpoint_url=f"https://{os.environ['R2_ACCOUNT_ID']}.r2.cloudflarestorage.com",
            aws_access_key_id=os.environ['R2_ACCESS_KEY_ID'],
            aws_secret_access_key=os.environ['R2_SECRET_ACCESS_KEY'],
        )
        log(f'writing to R2 bucket {self.bucket}')

    def put(self, body: bytes):
        self.s3.put_object(Bucket=self.bucket, Key='vehicles.json', Body=body,
                           ContentType='application/json', CacheControl='public, max-age=5')


# ---- main loop ------------------------------------------------------------------------------------

def subscribe(ctx, port: int, envelopes: list[str]):
    s = ctx.socket(zmq.SUB)
    s.setsockopt(zmq.RCVHWM, 1000)
    s.connect(f'{NDOV}:{port}')
    for e in envelopes:
        s.setsockopt_string(zmq.SUBSCRIBE, e)
    return s


def run(args):
    relay = Relay(make_inbox(BBOX), args.day_source or (str(ROOT / 'web/public/data') if args.local else DAY_BASE))
    sink = LocalSink(args.port) if args.local else R2Sink()
    relay.load_day()

    ctx = zmq.Context()
    bison_env = [f'/{o}/{d}' for o in OWNERS for d in ('KV6posinfo', 'KV17cvlinfo')]
    streams = {'kv6': [BISON_PORT, bison_env, None, time.time()],
               'ns': [INFOPLUS_PORT, [NS_ENVELOPE, DVS_ENVELOPE], None, time.time()]}

    def connect(name):
        port, envs, old, _ = streams[name]
        if old is not None:
            old.close(linger=0)
        streams[name][2] = subscribe(ctx, port, envs)
        streams[name][3] = time.time()

    for name in streams:
        connect(name)

    t_end = time.time() + args.minutes * 60 if args.minutes else math.inf
    next_write = time.time()
    log('listening to NDOV' + (f' for {args.minutes} min' if args.minutes else ''))
    try:
        while time.time() < t_end:
            poller = zmq.Poller()
            for _, _, sock, _ in streams.values():
                poller.register(sock, zmq.POLLIN)
            for sock, _ in poller.poll(500):
                name = next(n for n, s in streams.items() if s[2] is sock)
                parts = sock.recv_multipart()
                recv = time.time()
                streams[name][3] = recv
                payload = b''.join(parts[1:])
                try:
                    root = ET.fromstring(gzip.decompress(payload) if payload[:2] == b'\x1f\x8b' else payload)
                except (OSError, ET.ParseError):
                    continue
                if name == 'kv6':
                    relay.on_bison(parts[0].decode(errors='replace'), root, recv)
                elif parts[0].decode(errors='replace') == DVS_ENVELOPE:
                    relay.on_dvs(root, recv)
                else:
                    relay.on_ns(root, recv)
            now = time.time()
            for name, (_, _, _, last) in streams.items():
                if now - last > SILENT_S:
                    log(f'! {name} stream silent for {now - last:.0f} s, reconnecting')
                    relay.src[name]['err'] = 'stream silent, reconnecting'
                    connect(name)
                elif (relay.src[name].get('err') or '').startswith('stream silent') and now - last < 5:
                    relay.src[name]['err'] = None
            if now >= next_write:
                next_write = now + WRITE_S
                relay.load_day()
                relay.poll_ovapi()
                snap = relay.snapshot()
                try:
                    sink.put(json.dumps(snap, separators=(',', ':')).encode())
                except Exception as e:  # noqa: BLE001
                    log(f'! write failed: {e}')
                if args.verbose or int(now) % 30 < WRITE_S:
                    by = {}
                    for v in snap['v']:
                        by[v['src']] = by.get(v['src'], 0) + 1
                    kv6 = [v for v in snap['v'] if v['src'] == 'kv6']
                    joined = sum(1 for v in kv6 if v.get('tr'))
                    ages = sorted(now - v['ts'] for v in snap['v'] if v['src'] != 'ov')
                    log(f'{by} | kv6 with trip {joined}/{len(kv6)} | median age (kv6+ns) '
                        f'{ages[len(ages) // 2] if ages else 0:.0f} s | cancelled {len(snap["x"])}'
                        + (f' | errors: {"; ".join(snap["errors"])}' if snap['errors'] else ''))
    except KeyboardInterrupt:
        pass
    finally:
        ctx.destroy(linger=0)
        log('stopped')


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--local', action='store_true', help='write data/relay/vehicles.json and serve it, instead of R2')
    ap.add_argument('--port', type=int, default=8788)
    ap.add_argument('--day-source', help='URL or directory with day-YYYYMMDD.json (default: web/public/data '
                                         'with --local, else https://data.domstad.online)')
    ap.add_argument('--minutes', type=float, default=0, help='stop after this long (default: run forever)')
    ap.add_argument('-v', '--verbose', action='store_true', help='log every write instead of every 30 s')
    run(ap.parse_args())
