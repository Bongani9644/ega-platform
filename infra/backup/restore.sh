#!/usr/bin/env bash
# Restores a backup made by backup.sh into an EMPTY database, then checks it.
#
#   ./restore.sh <backup file> <target database url>
#   AGE_IDENTITY   private key file, if the backup is encrypted
#
# Never restore over the live database. Restore into a new database, check it, then switch the
# application's DATABASE_URL to it (see docs/runbook/backup-and-restore.md).
set -euo pipefail
src="${1:?backup file}"
target="${2:?target database url}"
sha256sum --check "$src.sha256"
work="$src"
if [[ "$src" == *.age ]]; then
  : "${AGE_IDENTITY:?Set AGE_IDENTITY to the private key file}"
  work="$(mktemp)"
  age --decrypt --identity "$AGE_IDENTITY" --output "$work" "$src"
  trap 'shred -u "$work" 2>/dev/null || rm -f "$work"' EXIT
fi
existing="$(psql "$target" -Atc "select count(*) from information_schema.tables where table_schema not in ('pg_catalog', 'information_schema')")"
if [[ "$existing" != "0" ]]; then echo "The target database is not empty; refusing to restore." >&2; exit 1; fi
# Roles are created by the migrations, not the dump; make sure app_user exists first.
psql "$target" -qc "do \$\$ begin if not exists (select 1 from pg_roles where rolname = 'app_user') then create role app_user nologin; end if; end \$\$;"
pg_restore --no-owner --exit-on-error --dbname="$target" "$work"
psql "$target" -Atc "select 'migrations applied: ' || count(*) from public.schema_migrations"
psql "$target" -Atc "select 'organisations: ' || count(*) from org.organisation"
psql "$target" -Atc "select 'audit events: ' || count(*) from audit.event"
echo "Restore finished. Check the counts against the source before switching over."
