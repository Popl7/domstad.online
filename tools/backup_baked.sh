#!/bin/sh
# Copy the baked output (web/public/tiles and web/public/data) to data/baked, or back.
#
#   tools/backup_baked.sh            after a bake: mirror both folders into data/baked
#   tools/backup_baked.sh --restore  copy data/baked back into web/public (nothing local is deleted)
#   tools/backup_baked.sh --force    back up even if the source has far fewer files than the copy
#
# data/ is meant to be a link to a synced folder (iCloud), which makes this the off-machine copy (#51).
# Set BACKUP_DIR to copy somewhere else.
set -eu

ROOT=$(cd "$(dirname "$0")/.." && pwd)
DEST=${BACKUP_DIR:-$ROOT/data/baked}
MODE=backup
FORCE=0
for arg in "$@"; do
  case $arg in
    --restore) MODE=restore ;;
    --force) FORCE=1 ;;
    *) echo "unknown option: $arg" >&2; exit 2 ;;
  esac
done

count() { [ -d "$1" ] && find "$1" -type f ! -name .DS_Store | wc -l | tr -d ' ' || echo 0; }

case $(cd "$ROOT/data" 2>/dev/null && pwd -P) in
  *"/Mobile Documents/"*) ;;
  *) [ -n "${BACKUP_DIR:-}" ] || echo "warning: data/ is not in iCloud, so $DEST is on this machine only" >&2 ;;
esac

for name in tiles data; do
  src=$ROOT/web/public/$name
  dst=$DEST/$name
  if [ $MODE = restore ]; then
    [ -d "$dst" ] || { echo "no backup at $dst" >&2; exit 1; }
    echo "restore $dst -> $src ($(count "$dst") files)"
    mkdir -p "$src"
    rsync -a --exclude .DS_Store "$dst/" "$src/"
  else
    n_src=$(count "$src")
    n_dst=$(count "$dst")
    if [ "$n_src" -eq 0 ]; then
      echo "$src is missing or empty; not touching the backup" >&2; exit 1
    fi
    # a half-finished bake must not wipe a good copy (rsync --delete mirrors)
    if [ $FORCE = 0 ] && [ $((n_src * 2)) -lt "$n_dst" ]; then
      echo "$src has $n_src files, the backup $n_dst; rerun with --force if that is right" >&2; exit 1
    fi
    echo "backup $src -> $dst ($n_src files)"
    mkdir -p "$dst"
    rsync -a --delete --exclude .DS_Store "$src/" "$dst/"
  fi
done
du -sh "$DEST"/tiles "$DEST"/data 2>/dev/null || true
