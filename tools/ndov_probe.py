"""Measure NDOV realtime (KV6/KV17 + NS GPS train positions) against what domstad.online shows.

Subscribes to the NDOV best-effort ZeroMQ streams for a while, keeps what concerns the scene and
compares it, every 20 s, with the live vehicles.json the site serves (OVapi buses + NS Virtual
Train API trains). Prints a summary and writes raw records to data/probe/ (git-ignored).

    pip install pyzmq pyproj requests        (all but pyzmq are already in the pipeline venv)
    .venv/bin/python tools/ndov_probe.py --minutes 30

NDOV best-effort streams are CC0, fair use, at most one connection per stream per user.
"""
from __future__ import annotations

import argparse
import collections
import csv
import datetime as dt
import gzip
import io
import json
import re
import statistics
import sys
import time
import zipfile
from pathlib import Path
from zoneinfo import ZoneInfo

import requests
import zmq
from pyproj import Transformer

ROOT = Path(__file__).resolve().parent.parent
NDOV = 'tcp://pubsub.besteffort.ndovloket.nl'
BISON_PORT, INFOPLUS_PORT = 7658, 7664
# U-OV buses are QBUZZ, Syntus/Keolis and Connexxion; U-OV trams are expected under CXX or IVU.
OWNERS = ['CXX', 'QBUZZ', 'KEOLIS', 'IVU']
NS_ENVELOPE = '/RIG/NStreinpositiesInterface5'
LIVE_URL = 'https://data.domstad.online/vehicles.json'
DAY_URL = 'https://data.domstad.online/day-{ymd}.json'
SAMPLE_S = 20
FRESH_S = 120  # a KV6 journey / GPS train counts as "present" if heard from within this many s
AMS = ZoneInfo('Europe/Amsterdam')

rd2wgs = Transformer.from_crs('EPSG:28992', 'EPSG:4326', always_xy=True)


def local(tag: str) -> str:
    return tag.rsplit('}', 1)[-1]


def kids(el) -> dict[str, str]:
    return {local(c.tag): (c.text or '').strip() for c in el}


def iso(s: str) -> float:
    return dt.datetime.fromisoformat(s.replace('Z', '+00:00')).timestamp()


def pct(xs, p):
    xs = sorted(xs)
    return xs[min(len(xs) - 1, int(p / 100 * len(xs)))] if xs else None


def fmt(xs, unit='s'):
    if not xs:
        return 'n/a'
    return f'p50 {pct(xs, 50):.0f}{unit}, p90 {pct(xs, 90):.0f}{unit} (n={len(xs)})'


def load_bbox():
    m = re.search(r'"BBOX":\s*"([^"]+)"', (ROOT / 'worker/wrangler.jsonc').read_text())
    lo0, la0, lo1, la1 = map(float, m.group(1).split(','))
    return lambda la, lo: lo0 <= lo <= lo1 and la0 <= la <= la1


def load_scene_keys(ymd: str, gtfs_zip: Path):
    """KV6 keys (owner:line:journey) of the trips that cross the scene today, from the day bundle
    joined to GTFS trips.txt realtime_trip_id. Also returns every realtime_trip_id in the GTFS."""
    day = requests.get(DAY_URL.format(ymd=ymd), timeout=30).json()
    scene_trips = day['trips']
    rtype = {rid: r['t'] for rid, r in day['routes'].items()}
    keys: dict[str, int] = {}  # kv6 key -> route_type
    all_rt: set[str] = set()
    if not gtfs_zip.exists():
        print(f'! {gtfs_zip} missing: no GTFS join, scene membership from coordinates only')
        return keys, all_rt, day
    with zipfile.ZipFile(gtfs_zip) as z, z.open('trips.txt') as f:
        for row in csv.DictReader(io.TextIOWrapper(f, 'utf-8-sig')):
            rt = row.get('realtime_trip_id')
            if not rt:
                continue
            all_rt.add(rt)
            t = scene_trips.get(row['trip_id'])
            if t:
                keys[rt] = rtype.get(t[0], -1)
    return keys, all_rt, day


class Probe:
    def __init__(self, inbox, scene_keys, all_rt, out: Path):
        self.inbox = inbox
        self.scene_keys = scene_keys
        self.all_rt = all_rt
        self.out = out
        self.raw = open(out / 'records.jsonl', 'w')
        self.env_count = collections.Counter()
        self.env_items = collections.Counter()
        self.owner_lines = collections.defaultdict(collections.Counter)  # owner -> line -> items (nationwide)
        self.saved_sample: set[str] = set()
        # KV6 per journey: last state + histories while in the scene
        self.j_last: dict[str, dict] = {}
        self.j_in: dict[str, bool] = {}
        self.j_ts_in: dict[str, list[float]] = collections.defaultdict(list)  # message timestamps while in scene
        self.j_pos_in: dict[str, list[float]] = collections.defaultdict(list)  # same, coordinate-bearing only
        self.latency: dict[str, list[float]] = collections.defaultdict(list)  # owner -> recv - ts
        self.types = collections.Counter()
        self.punct_seen: set[str] = set()
        self.cancels: dict[str, str] = {}
        self.kv17_items = 0
        # NS GPS
        self.ns_last: dict[str, dict] = {}
        self.ns_gps_in: dict[str, list[float]] = collections.defaultdict(list)
        self.ns_latency: list[float] = []
        # comparisons
        self.samples: list[dict] = []

    def log(self, **rec):
        self.raw.write(json.dumps(rec) + '\n')

    # ---- KV6 / KV17 ------------------------------------------------------------------------------
    def on_bison(self, env: str, root, recv: float):
        owner = env.strip('/').split('/')[0]
        dossier = env.rsplit('/', 1)[-1]
        body = next((c for c in root if local(c.tag) == dossier), None)
        if body is None:
            return
        if dossier.startswith('KV6'):
            for m in body:
                self.on_kv6(owner, local(m.tag), kids(m), recv)
        elif dossier.startswith('KV17'):
            self.on_kv17(body, recv)

    def on_kv6(self, owner: str, typ: str, f: dict, recv: float):
        self.env_items[f'/{owner}/KV6'] += 1
        line = f.get('lineplanningnumber', '')
        self.owner_lines[owner][line] += 1
        key = f"{f.get('dataownercode', owner)}:{line}:{f.get('journeynumber', '')}"
        la = lo = None
        try:
            x, y = float(f.get('rd-x', -1)), float(f.get('rd-y', -1))
            if x > 0 and y > 0:
                lo, la = rd2wgs.transform(x, y)
        except ValueError:
            pass
        if la is not None:
            self.j_in[key] = self.inbox(la, lo)
        known = key in self.scene_keys
        if not (known or self.j_in.get(key)):
            return
        try:
            ts = iso(f['timestamp'])
        except (KeyError, ValueError):
            ts = recv
        punct = f.get('punctuality')
        self.j_last[key] = {'recv': recv, 'ts': ts, 'type': typ, 'la': la, 'lo': lo, 'veh': f.get('vehiclenumber'),
                            'p': int(punct) if punct not in (None, '') else None, 'known': known}
        if self.j_in.get(key):
            self.j_ts_in[key].append(ts)
            if la is not None:
                self.j_pos_in[key].append(ts)
            self.latency[owner].append(recv - ts)
            self.types[typ] += 1
            if punct not in (None, ''):
                self.punct_seen.add(key)
        self.log(k='kv6', recv=round(recv, 1), key=key, type=typ, ts=ts, la=la, lo=lo, p=self.j_last[key]['p'],
                 veh=f.get('vehiclenumber'), inbox=self.j_in.get(key), known=known)

    def on_kv17(self, body, recv: float):
        for el in body.iter():
            f = kids(el)
            if 'journeynumber' not in f or 'dataownercode' not in f:
                continue
            self.kv17_items += 1
            key = f"{f['dataownercode']}:{f.get('lineplanningnumber', '')}:{f['journeynumber']}"
            tags = {local(d.tag) for d in el.iter()}
            if key in self.scene_keys and any('CANCEL' in t and 'RECOVER' not in t for t in tags):
                self.cancels[key] = ','.join(sorted(t for t in tags if t.startswith('KV17')))
                self.log(k='kv17', recv=round(recv, 1), key=key, tags=self.cancels[key])

    # ---- NS GPS train positions ------------------------------------------------------------------
    def on_ns(self, root, recv: float):
        for tl in root.iter():
            if local(tl.tag) != 'TreinLocation':
                continue
            nr = next((c.text for c in tl if local(c.tag) == 'TreinNummer'), None)
            part = next((c for c in tl if local(c.tag) == 'TreinMaterieelDelen'), None)
            if not nr or part is None:
                continue
            f = kids(part)
            try:
                la, lo = float(f['Latitude']), float(f['Longitude'])
                ts = iso(f['GpsDatumTijd'])
            except (KeyError, ValueError):
                continue
            self.env_items['/RIG/NStreinposities'] += 1
            if not self.inbox(la, lo):
                if nr in self.ns_last:
                    self.ns_last[nr]['in'] = False
                continue
            prev = self.ns_last.get(nr)
            if not prev or prev['ts'] != ts:
                self.ns_gps_in[nr].append(ts)
                self.ns_latency.append(recv - ts)
            self.ns_last[nr] = {'ts': ts, 'recv': recv, 'la': la, 'lo': lo, 'in': True,
                                'sp': f.get('Snelheid'), 'b': f.get('Richting')}
            self.log(k='ns', recv=round(recv, 1), nr=nr, ts=ts, la=la, lo=lo, sp=f.get('Snelheid'))

    # ---- comparison with what the site shows ----------------------------------------------------------
    def sample(self):
        now = time.time()
        try:
            live = requests.get(LIVE_URL, timeout=8, headers={'cache-control': 'no-cache'}).json()
        except Exception as e:  # noqa: BLE001
            print(f'  live fetch failed: {e}')
            return
        ov = {}
        ns = {}
        for v in live.get('v', []):
            if not self.inbox(v['la'], v['lo']):
                continue
            if v['src'] == 'ov':
                parts = v['id'].split(':')  # "2026-12-09:KEOLIS:5350:42282" = day:owner:line:journey
                ov[':'.join(parts[1:4])] = now - v['ts']
            else:
                ns[v.get('l', v['id'])] = now - v['ts']
        kv6 = {k: now - s['ts'] for k, s in self.j_last.items() if self.j_in.get(k) and now - s['ts'] < FRESH_S}
        gps = {n: now - s['ts'] for n, s in self.ns_last.items() if s['in'] and now - s['ts'] < FRESH_S}
        s = {'t': now, 'file_age': now - live.get('t', now), 'errors': live.get('errors', []),
             'ov': ov, 'kv6': kv6, 'ns': ns, 'gps': gps,
             'kv6_only': sorted(set(kv6) - set(ov)), 'ov_only': sorted(set(ov) - set(kv6))}
        self.samples.append(s)
        self.log(k='sample', **{k: v for k, v in s.items()})
        err = f" | site errors: {'; '.join(s['errors'])}" if s['errors'] else ''
        print(f"  {time.strftime('%H:%M:%S')}  site: {len(ov)} bus/tram (median age {pct(list(ov.values()), 50) or 0:.0f}s), "
              f"{len(ns)} trains | NDOV: {len(kv6)} KV6 (median age {pct(list(kv6.values()), 50) or 0:.0f}s), "
              f"{len(gps)} GPS trains{err}", flush=True)

    def save_sample(self, env: str, xml: bytes):
        if env not in self.saved_sample:
            self.saved_sample.add(env)
            (self.out / f"sample{env.replace('/', '_')}.xml").write_bytes(xml)


def run(args):
    out = ROOT / 'data/probe'
    out.mkdir(parents=True, exist_ok=True)
    ymd = dt.datetime.now(AMS).strftime('%Y%m%d')
    print(f'loading scene trips for {ymd} ...', flush=True)
    scene_keys, all_rt, _ = load_scene_keys(ymd, Path(args.gtfs))
    types = collections.Counter(scene_keys.values())
    print(f'  {len(scene_keys)} scene trips with a realtime id (tram {types[0]}, rail {types[2]}, bus {types[3]})')
    probe = Probe(load_bbox(), scene_keys, all_rt, out)

    ctx = zmq.Context()
    bison = ctx.socket(zmq.SUB)
    bison.connect(f'{NDOV}:{BISON_PORT}')
    for o in OWNERS:
        bison.setsockopt_string(zmq.SUBSCRIBE, f'/{o}/KV6posinfo')
        bison.setsockopt_string(zmq.SUBSCRIBE, f'/{o}/KV17cvlinfo')
    infoplus = ctx.socket(zmq.SUB)
    infoplus.connect(f'{NDOV}:{INFOPLUS_PORT}')
    infoplus.setsockopt_string(zmq.SUBSCRIBE, NS_ENVELOPE)
    poller = zmq.Poller()
    poller.register(bison, zmq.POLLIN)
    poller.register(infoplus, zmq.POLLIN)

    import xml.etree.ElementTree as ET
    t_end = time.time() + args.minutes * 60
    next_sample = time.time() + SAMPLE_S
    print(f'listening for {args.minutes} min (comparing with {LIVE_URL} every {SAMPLE_S} s) ...', flush=True)
    try:
        while time.time() < t_end:
            for sock, _ in poller.poll(500):
                parts = sock.recv_multipart()
                recv = time.time()
                env = parts[0].decode(errors='replace')
                payload = b''.join(parts[1:])
                try:
                    xml = gzip.decompress(payload)
                except OSError:
                    xml = payload
                probe.env_count[env] += 1
                probe.save_sample(env, xml)
                try:
                    root = ET.fromstring(xml)
                except ET.ParseError:
                    continue
                if sock is bison:
                    probe.on_bison(env, root, recv)
                else:
                    probe.on_ns(root, recv)
            if time.time() >= next_sample:
                next_sample += SAMPLE_S
                probe.sample()
    except KeyboardInterrupt:
        print('stopped early')
    finally:
        probe.raw.close()
        ctx.destroy(linger=0)
    report(probe, out, args.minutes)


def report(p: Probe, out: Path, minutes: float):
    def intervals(hist: dict[str, list[float]]):
        d = []
        for ts in hist.values():
            u = sorted(set(ts))
            d += [b - a for a, b in zip(u, u[1:]) if b - a < 300]
        return d

    in_scene = {k for k, v in p.j_in.items() if v}
    by_owner = collections.Counter(k.split(':')[0] for k in in_scene)
    trams = {k for k in in_scene if p.scene_keys.get(k) == 0}
    joined = [k for k in in_scene if k in p.all_rt]
    ov_age = [a for s in p.samples for a in s['ov'].values()]
    kv6_age = [a for s in p.samples for a in s['kv6'].values()]
    gps_age = [a for s in p.samples for a in s['gps'].values()]
    kv6_only = collections.Counter(k for s in p.samples for k in s['kv6_only'])
    ov_only = collections.Counter(k for s in p.samples for k in s['ov_only'])
    n = max(1, len(p.samples))
    site_errs = collections.Counter(e for s in p.samples for e in s['errors'])
    expected_trams = sorted({k for k, t in p.scene_keys.items() if t == 0})

    lines = [
        f'# NDOV probe, {dt.datetime.now(AMS):%Y-%m-%d %H:%M} ({minutes:g} min, {len(p.samples)} comparisons)', '',
        '## Streams (nationwide)',
        *[f'- `{e}`: {c} messages' for e, c in sorted(p.env_count.items())],
        f"- IVU lines seen: {dict(p.owner_lines.get('IVU', {})) or 'none'}",
        f"- CXX tram line U020/U021/U022 items: "
        f"{ {l: c for l, c in p.owner_lines.get('CXX', {}).items() if l.upper() in ('U020', 'U021', 'U022')} or 'none'}",
        '', '## Buses and trams (KV6, in the scene)',
        f'- journeys seen in the scene: {len(in_scene)} ({dict(by_owner)})',
        f'- of which trams (route_type 0): {len(trams)}; scene tram trips today: {len(expected_trams)}',
        f'- joinable to GTFS realtime_trip_id: {len(joined)}/{len(in_scene)}',
        f'- with punctuality: {len(p.punct_seen & in_scene)}/{len(in_scene)}',
        f'- message types: {dict(p.types)}',
        f'- interval between messages per journey: {fmt(intervals(p.j_ts_in))}',
        f'- interval between position messages per journey: {fmt(intervals(p.j_pos_in))}',
        *[f'- feed latency {o} (receive - KV6 timestamp): {fmt(v)}' for o, v in sorted(p.latency.items())],
        f'- KV17 items nationwide: {p.kv17_items}; cancellations of scene trips: {len(p.cancels)}',
        '', '## Compared with what domstad.online shows',
        f'- position age, site buses (OVapi): {fmt(ov_age)}',
        f'- position age, KV6: {fmt(kv6_age)}',
        f'- vehicles per sample: site {sum(len(s["ov"]) for s in p.samples) / n:.0f} vs KV6 {sum(len(s["kv6"]) for s in p.samples) / n:.0f}',
        f'- journeys only in KV6 (in >=25% of samples): {sorted(k for k, c in kv6_only.items() if c >= n / 4)[:30]}',
        f'- journeys only on the site (in >=25% of samples): {sorted(k for k, c in ov_only.items() if c >= n / 4)[:30]}',
        f'- site errors during the run: {dict(site_errs) or "none"}',
        '', '## Trains',
        f'- position age, NS GPS stream: {fmt(gps_age)}',
        f'- GPS update interval per train: {fmt(intervals(p.ns_gps_in))}',
        f'- GPS stream latency (receive - GPS time): {fmt(p.ns_latency)}',
        f'- trains per sample: site {sum(len(s["ns"]) for s in p.samples) / n:.1f} vs GPS {sum(len(s["gps"]) for s in p.samples) / n:.1f}',
        '', f'Raw records: {out / "records.jsonl"}; one XML sample per stream: {out}/sample_*.xml',
    ]
    text = '\n'.join(lines)
    (out / 'summary.md').write_text(text + '\n')
    print('\n' + text)


if __name__ == '__main__':
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--minutes', type=float, default=30)
    ap.add_argument('--gtfs', default=str(ROOT / 'data/raw/gtfs/gtfs-nl.zip'))
    run(ap.parse_args())
    sys.exit(0)
