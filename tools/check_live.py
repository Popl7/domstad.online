#!/usr/bin/env python3
"""Health check for domstad.online. Exits 1 with a list of problems, 0 when all is well.

Checks (GET, not HEAD: the data domain is edge-cached and HEAD does not fill that cache):
  - the site answers 200
  - vehicles.json is fresh (t within MAX_AGE seconds) and was written by the relay
    (by == "relay"; when the relay stalls for 60 s the Worker cron takes over with by == "cron")
  - day-<today>.json exists on the data domain (today in Europe/Amsterdam)

Standard library only. Run by hand or from .github/workflows/monitor.yml.
"""
import json
import sys
import time
import urllib.request
from datetime import datetime
from zoneinfo import ZoneInfo

SITE = "https://domstad.online/"
DATA = "https://data.domstad.online"
MAX_AGE = 90  # seconds; the relay writes every 5 s
RETRY_AFTER = 20  # seconds before the one retry (a single hiccup is not an alert)


def get(url):
    req = urllib.request.Request(url, headers={"User-Agent": "domstad-monitor/1"})
    with urllib.request.urlopen(req, timeout=15) as r:
        return r.status, r.read()


def problems():
    out = []
    try:
        status, _ = get(SITE)
        if status != 200:
            out.append(f"site answered {status}")
    except Exception as e:
        out.append(f"site unreachable: {e}")

    try:
        _, body = get(f"{DATA}/vehicles.json")
        d = json.loads(body)
        age = time.time() - d["t"]
        if age > MAX_AGE:
            out.append(f"vehicles.json is {age:.0f} s old (limit {MAX_AGE} s)")
        if d.get("by") != "relay":
            out.append(f'vehicles.json was written by "{d.get("by")}", not the relay')
    except Exception as e:
        out.append(f"vehicles.json unreadable: {e}")

    today = datetime.now(ZoneInfo("Europe/Amsterdam")).strftime("%Y%m%d")
    try:
        status, body = get(f"{DATA}/day-{today}.json")
        if status != 200 or len(body) < 1000:
            out.append(f"day-{today}.json looks wrong (status {status}, {len(body)} bytes)")
    except Exception as e:
        out.append(f"day-{today}.json missing: {e}")
    return out


def main():
    found = problems()
    if found:
        time.sleep(RETRY_AFTER)
        found = problems()
    if found:
        print("domstad.online: PROBLEMS", file=sys.stderr)
        for p in found:
            print(f"- {p}", file=sys.stderr)
        return 1
    print("domstad.online: ok")
    return 0


if __name__ == "__main__":
    sys.exit(main())
