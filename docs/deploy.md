# Deploy

Part of [Domstad.online](../README.md).


The site runs on Cloudflare's free plan: a Worker for the site and cron, and an R2 bucket served at
`data.domstad.online` for the live data.

## One-time setup

1. **Domain**: add `domstad.online` to Cloudflare (*Add a domain* → Free plan), set the two Cloudflare
   nameservers at the registrar, and wait until the zone shows *Active*.
2. **R2 bucket**: create it before the first deploy, because the cron writes to it.
   ```sh
   cd worker
   npx wrangler r2 bucket create domstad-live-data
   npx wrangler r2 bucket cors set domstad-live-data --file r2-cors.json
   ```
   Then go to Dashboard → R2 → `domstad-live-data` → Settings → Custom Domains and add
   `data.domstad.online`.
3. **First timetable**: upload today's bundle so the site works before the Action has run.
   ```sh
   npx wrangler r2 object put domstad-live-data/day-YYYYMMDD.json \
     --file ../data/out/day-YYYYMMDD.json --content-type application/json --remote
   ```
4. **GitHub Action**: add the repository secrets `CLOUDFLARE_API_TOKEN` (a token with
   *Workers R2 Storage: Edit*) and `CLOUDFLARE_ACCOUNT_ID`. Then run
   *Actions → daily timetable → Run workflow* once to check it. After that it runs every night at 01:20 UTC.
5. **Trains** (optional): `npx wrangler secret put NS_API_KEY`.

## Every release

```sh
tools/deploy.sh            # checks, builds once, uploads to staging, asks, then puts the same build live
tools/deploy.sh --check    # only the checks: on develop, committed, pushed, tiles present, ci green on GitHub
tools/deploy.sh --staging  # only staging, nothing goes live
```

It runs from the machine with the tiles (they are not in git). Before anything goes out it checks that `develop` is
committed and pushed and that its `ci` run on GitHub is green (`gh`; `--no-ci` skips that). Staging is a
[Workers Preview](https://developers.cloudflare.com/workers/previews/) named `staging`, at
`https://staging-domstad-live.<your subdomain>.workers.dev` (the `previews` block in `worker/wrangler.jsonc`): its own
pigeons, no cron, no R2 and no NS key, so it never writes the live data or fetches anything upstream; the page reads
the live data from `data.domstad.online`, so it shows the real buses. The first time, Wrangler may ask
to switch on the account's workers.dev subdomain. Staging gets its address (`preview_urls` in `wrangler.jsonc`) only once
a release with that setting is live, so the first release after it was added goes out once with `--skip-staging`. Each upload also carries the live release's `/assets/` files, so a visitor who still gets the old `index.html` while
the release spreads doesn't get a blank page. After a release the commit is tagged `live` (pushed), and the script
says when the relay needs a pull and restart. Back one version: `cd worker && npx wrangler rollback`.

By hand, without staging: `cd web && npm run build && cd ../worker && npx wrangler deploy`.

The production build reads the live data from `VITE_DATA_BASE` (`https://data.domstad.online`, set in
`web/.env.production`), straight from R2 with no Worker requests. If that fails, it falls back to the
Worker's `/api/` routes.

`web/public/_headers` sets the headers of the static files: hashed `/assets/*` cached for a year, tiles and data for an hour
(then stale-while-revalidate), and the tiles as `application/x-protobuf` (Cloudflare only compresses types on its list;
`model/gltf-binary` is not on it). Rules that match the same path add up instead of overriding each other.

Free-plan budget: the cron uses 1,440 Worker runs a day (about 3–8 ms CPU each). Visitor traffic
goes to static assets and R2. The relay writes `vehicles.json` every 5 s: about 520k R2 Class A
operations a month (the free tier has 1M).

## Relay (on a VM)

The relay needs outbound TCP 7658, 7664 (NDOV) and 443, about 50 MB of RAM and Python 3.10+. Nothing
connects to it. Day bundles must contain the `rt` map (the nightly Action builds them with it).

1. **R2 token**: Dashboard → R2 → *Manage API tokens* → *Create API token* → *Object Read & Write*,
   limited to `domstad-live-data`. Note the Access Key ID, the Secret Access Key and the account ID.
2. **Install** (as a user with sudo; the service runs as the `domstad` user):
   ```sh
   sudo useradd --system --home /opt/domstad --shell /usr/sbin/nologin domstad
   sudo git clone https://github.com/Popl7/domstad.online.git /opt/domstad
   sudo python3 -m venv /opt/domstad/.venv
   sudo /opt/domstad/.venv/bin/pip install -r /opt/domstad/relay/requirements.txt
   sudo install -m 600 /opt/domstad/relay/relay.env.example /etc/domstad-relay.env
   sudoedit /etc/domstad-relay.env             # fill in the R2_* values
   sudo cp /opt/domstad/relay/domstad-relay.service /etc/systemd/system/
   sudo systemctl daemon-reload && sudo systemctl enable --now domstad-relay
   journalctl -u domstad-relay -f              # a status line every 30 s
   ```
3. **Check**: `curl -s https://data.domstad.online/vehicles.json | head -c 200` shows `"by":"relay"`
   and a `t` a few seconds old.

Update: `cd /opt/domstad && sudo git pull && sudo systemctl restart domstad-relay`.
Rollback: `sudo systemctl stop domstad-relay`; the Worker cron takes over within a minute.
