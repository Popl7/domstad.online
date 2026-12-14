#!/bin/sh
# Release the site: check, build once, try that build on the staging Preview, then put the same build live.
#
#   tools/deploy.sh             the whole release (asks before it goes live)
#   tools/deploy.sh --staging   only the Preview: build and upload to staging, no question, nothing live
#   tools/deploy.sh --no-ci     skip the check that GitHub's ci run is green (when GitHub is down)
#   tools/deploy.sh --check     only the checks below: is this commit fit to go out?
#   tools/deploy.sh --skip-staging  straight live after the checks (only when staging has no address, see below)
#
# Runs from this machine: the tiles (web/public/tiles) are not in git, so only here can the full site be built (#58).
# Staging is a Workers Preview named "staging": https://staging-domstad-live.<your subdomain>.workers.dev. It has its own
# pigeons (its own Durable Object namespace), no cron (crons only run on production) and reads the live data from
# data.domstad.online like the real site. After a release the commit is tagged "live" (git tag, pushed), so it is
# always clear what runs; `cd worker && npx wrangler rollback` goes back one version.
# Staging only gets its address ("preview_urls" in worker/wrangler.jsonc) once a release with that setting is live:
# the first release after it was added goes out with --skip-staging.
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
STAGING_ONLY=0
CHECK_ONLY=0
SKIP_STAGING=0
CHECK_CI=1
for arg in "$@"; do
  case $arg in
    --staging) STAGING_ONLY=1 ;;
    --no-ci) CHECK_CI=0 ;;
    --check) CHECK_ONLY=1 ;;
    --skip-staging) SKIP_STAGING=1 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done
cd "$ROOT"
fail() { echo "deploy: $*" >&2; exit 1; }

# ---- what is about to go out: develop, committed, pushed, and checked by GitHub ----
[ "$(git rev-parse --abbrev-ref HEAD)" = develop ] || fail "not on develop"
[ -z "$(git status --porcelain -- web worker)" ] || fail "uncommitted changes in web/ or worker/ (they would go out unreviewed)"
git fetch -q origin develop
HEAD_SHA=$(git rev-parse HEAD)
[ "$HEAD_SHA" = "$(git rev-parse origin/develop)" ] || fail "develop is not the same as origin/develop: push or pull first"
[ -f web/public/tiles/index.json ] || fail "no tiles in web/public/tiles (tools/backup_baked.sh --restore brings them back)"
VERSION=$(sed -n 's/.*"version": "\(.*\)".*/\1/p' web/package.json | head -1)
SHORT=$(git rev-parse --short HEAD)

if [ $CHECK_CI = 1 ]; then
  command -v gh >/dev/null || fail "gh (GitHub CLI) not found; install it, or pass --no-ci"
  # ci skips commits that only touch Markdown and docs/: take the newest run on develop that this commit builds on,
  # as long as nothing but those files changed since
  found=0
  for line in $(gh run list --workflow ci.yml --branch develop --limit 30 \
      --json headSha,status,conclusion --jq '.[] | "\(.headSha),\(.status),\(.conclusion)"'); do
    sha=${line%%,*}; rest=${line#*,}; status=${rest%%,*}; conclusion=${rest#*,}
    git merge-base --is-ancestor "$sha" HEAD 2>/dev/null || continue
    if [ -n "$(git diff --name-only "$sha" HEAD | grep -v -E '\.md$|^docs/' || true)" ]; then
      [ "$sha" = "$HEAD_SHA" ] || fail "no ci run for $SHORT yet (it changes more than docs): wait for it, or pass --no-ci"
    fi
    [ "$status" = completed ] || fail "ci for $(git rev-parse --short "$sha") is still $status: wait for it"
    [ "$conclusion" = success ] || fail "ci for $(git rev-parse --short "$sha") ended $conclusion: fix that first"
    found=1
    break
  done
  [ $found = 1 ] || fail "no ci run found for this commit: wait for it, or pass --no-ci"
  echo "ci: green"
fi

[ $CHECK_ONLY = 1 ] && { echo "fit to deploy: $VERSION ($SHORT)"; exit 0; }

# ---- build once; staging and production get the same web/dist ----
echo "building $VERSION ($SHORT)"
(cd web && npm run build >/dev/null)

# The live release's /assets/ files go into this upload too. While a release spreads over Cloudflare's servers, a visitor
# can get the old index.html from one server and ask another, already on the new version, for its JavaScript: without
# the old file that is a 404 and a blank page until a reload. Hashed names never clash, and only the live release's
# files are added (what its index.html names), so it costs one release's JS and CSS.
LIVE=https://domstad.online
if live_index=$(curl -fsS --max-time 15 "$LIVE/"); then
  kept=0
  for a in $(printf '%s' "$live_index" | grep -o '/assets/[A-Za-z0-9._-]*' | sort -u); do
    [ -f "web/dist$a" ] && continue
    if curl -fsS --max-time 60 -o "web/dist$a" "$LIVE$a"; then kept=$((kept + 1)); else echo "warning: could not fetch $LIVE$a" >&2; fi
  done
  echo "kept $kept file(s) of the live release in /assets/"
else
  echo "warning: $LIVE did not answer: the live release's /assets/ are not kept this time" >&2
fi
if [ $SKIP_STAGING = 1 ]; then
  [ $STAGING_ONLY = 0 ] || fail "--staging and --skip-staging together make no sense"
  printf '\nNo staging this time. Put %s (%s) live? [y/N] ' "$VERSION" "$SHORT"
else
  echo "uploading to staging"
  LOG=$(mktemp)
  trap 'rm -f "$LOG"' EXIT
  # (wrangler's output is kept to find the address; its exit code goes through a file, a pipe would lose it)
  { (cd worker && npx wrangler preview --name staging --tag "v$VERSION" --message "$VERSION $SHORT"); echo $? > "$LOG.rc"; } 2>&1 | tee "$LOG"
  rc=$(cat "$LOG.rc"); rm -f "$LOG.rc"
  [ "$rc" = 0 ] || fail "wrangler preview failed (exit $rc)"
  if grep -q 'no active URLs' "$LOG"; then
    fail "staging was uploaded but has no address yet: the live Worker doesn't have preview_urls yet.
  Put this release live once without staging: tools/deploy.sh --skip-staging"
  fi
  URL=$(grep -o 'https://staging-[A-Za-z0-9.-]*workers\.dev' "$LOG" | head -1 || true)
  [ $STAGING_ONLY = 1 ] && { echo "staging: ${URL:-see above}. Nothing went live."; exit 0; }
  printf '\nLook at staging: %s\nPut %s (%s) live? [y/N] ' "${URL:-the address above}" "$VERSION" "$SHORT"
fi
read -r answer
case $answer in
  y|Y|yes) ;;
  *) echo "not deployed"; exit 0 ;;
esac

# what changed since the last release, for the relay (it runs on its own server)
LAST_LIVE=$(git rev-parse -q --verify refs/tags/live || true)
(cd worker && npx wrangler deploy --message "$VERSION $SHORT")
git tag -f live HEAD >/dev/null
git push -q -f origin refs/tags/live
echo "live: $VERSION ($SHORT), tagged live"

if [ -z "$LAST_LIVE" ] || [ -n "$(git diff --name-only "$LAST_LIVE" HEAD -- relay worker/wrangler.jsonc)" ]; then
  echo "the relay or its config changed since the last release: on the relay server run"
  echo "  cd /opt/domstad && sudo git pull && sudo systemctl restart domstad-relay"
fi
