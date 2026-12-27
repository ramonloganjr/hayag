#!/usr/bin/env bash
# Writes a database dump and a copy of the stored originals to backups/<timestamp>.
# Usage: npm run backup [-- <folder>]
set -euo pipefail
cd "$(dirname "$0")/.."
umask 077
# Read .env the way the application does. Values already set in the environment win.
setting() {
  if [ -n "${!1:-}" ]; then echo "${!1}"; elif command -v node >/dev/null; then node --env-file-if-exists=.env -p "process.env['$1'] ?? ''"; fi
}
sha256() { if command -v sha256sum >/dev/null; then sha256sum "$@"; else shasum -a 256 "$@"; fi; }

DATABASE_URL="$(setting DATABASE_URL)"
STORAGE_DIR="$(setting STORAGE_DIR)"
STORAGE_DIR="${STORAGE_DIR:-./storage}"
[ -n "$DATABASE_URL" ] || { echo 'Set DATABASE_URL first.' >&2; exit 1; }
[ -d "$STORAGE_DIR" ] || { echo "The storage folder $STORAGE_DIR does not exist." >&2; exit 1; }

OUT="${1:-backups}/$(date -u +%Y%m%dT%H%M%SZ)"
mkdir -p "$OUT.partial"
# The database goes first. Files are only ever added, so every file it names is in the later copy.
pg_dump --format=custom --no-owner --file="$OUT.partial/database.dump" "$DATABASE_URL"
tar -C "$STORAGE_DIR" -czf "$OUT.partial/storage.tar.gz" .
( cd "$OUT.partial" && sha256 database.dump storage.tar.gz > SHA256SUMS )
mv "$OUT.partial" "$OUT"
echo "Backup written to $OUT"
