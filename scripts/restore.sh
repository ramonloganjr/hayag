#!/usr/bin/env bash
# Puts a backup into an empty database and an empty storage folder. It never overwrites.
# Usage: npm run restore -- backups/<timestamp>
set -euo pipefail
FROM="$(cd "${1:?Usage: npm run restore -- backups/<timestamp>}" && pwd)"
cd "$(dirname "$0")/.."
setting() {
  if [ -n "${!1:-}" ]; then echo "${!1}"; elif command -v node >/dev/null; then node --env-file-if-exists=.env -p "process.env['$1'] ?? ''"; fi
}
check() { if command -v sha256sum >/dev/null; then sha256sum -c "$@"; else shasum -a 256 -c "$@"; fi; }

DATABASE_URL="$(setting DATABASE_URL)"
STORAGE_DIR="$(setting STORAGE_DIR)"
STORAGE_DIR="${STORAGE_DIR:-./storage}"
[ -n "$DATABASE_URL" ] || { echo 'Set DATABASE_URL first.' >&2; exit 1; }

( cd "$FROM" && check SHA256SUMS )
TABLES="$(psql "$DATABASE_URL" -Atc "select count(*) from information_schema.tables where table_schema not in ('pg_catalog', 'information_schema')")"
[ "$TABLES" = 0 ] || { echo "The database already has $TABLES tables. Restore into an empty one." >&2; exit 1; }
mkdir -p "$STORAGE_DIR"
[ -z "$(find "$STORAGE_DIR" -mindepth 1 ! -name .gitkeep -print -quit)" ] || { echo "$STORAGE_DIR is not empty. Restore into an empty folder." >&2; exit 1; }

pg_restore --no-owner --exit-on-error --single-transaction --dbname="$DATABASE_URL" "$FROM/database.dump"
tar -C "$STORAGE_DIR" -xzf "$FROM/storage.tar.gz"
echo "Restored $FROM"
