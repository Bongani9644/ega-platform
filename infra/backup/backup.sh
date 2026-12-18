#!/usr/bin/env bash
# Backs up the EGA Connect database to a compressed, checksummed file, optionally encrypted.
#
#   DATABASE_URL   connection string of the database to back up (required)
#   BACKUP_DIR     where backups go (default ./backups)
#   KEEP_DAYS      delete local backups older than this (default 35)
#   AGE_RECIPIENT  if set, encrypt with age (https://age-encryption.org) to this public key; keep the
#                  private key offline. Strongly recommended for any copy that leaves the server.
#
# Schedule daily (for example 01:30 South African time) and copy BACKUP_DIR to separate storage in
# another region. Document files are backed up by the storage service's own versioning (see runbook).
set -euo pipefail
: "${DATABASE_URL:?Set DATABASE_URL}"
BACKUP_DIR="${BACKUP_DIR:-./backups}"
KEEP_DAYS="${KEEP_DAYS:-35}"
mkdir -p "$BACKUP_DIR"
stamp="$(date -u +%Y%m%dT%H%M%SZ)"
file="$BACKUP_DIR/ega-connect-$stamp.dump"

pg_dump --format=custom --compress=9 --no-owner --file="$file" "$DATABASE_URL"
pg_restore --list "$file" > /dev/null   # the file is readable as a backup

if [[ -n "${AGE_RECIPIENT:-}" ]]; then
  age --recipient "$AGE_RECIPIENT" --output "$file.age" "$file"
  shred -u "$file" 2>/dev/null || rm -f "$file"
  file="$file.age"
fi
sha256sum "$file" > "$file.sha256"
find "$BACKUP_DIR" -name 'ega-connect-*' -type f -mtime +"$KEEP_DAYS" -delete
echo "$file"
