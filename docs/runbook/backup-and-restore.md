# Backup and restore

## What is backed up
* **Database** (all platform data, including the audit log): `infra/backup/backup.sh`.
* **Document files** (Passport documents, report PDFs): kept in object storage. Turn on versioning and a 30-day keep rule on the bucket when hosting is chosen; the database backup does not contain the files.
* **Keycloak** (sign-in accounts): its own database, backed up with the same script pointed at it.

## Targets (proposed; confirm with EGA)
| | Target |
|---|---|
| Most data that may be lost (RPO) | 24 hours with nightly backups; 5 minutes once the hosting provider's point-in-time recovery is turned on |
| Time to be running again (RTO) | 4 hours |
| Keep | 30 daily copies, plus one a month for 12 months |
| Where | A second region or provider from the live database, encrypted |

## Taking a backup
```
DATABASE_URL=postgresql://… BACKUP_DIR=/backups KEEP_DAYS=30 AGE_RECIPIENT=age1… infra/backup/backup.sh
```
It writes a compressed dump, checks it can be read, encrypts it with `age` when `AGE_RECIPIENT` is set, writes a SHA-256 checksum and deletes copies older than `KEEP_DAYS`. Run it nightly from the scheduler of the hosting provider. Keep the `age` private key offline, with two named EGA people.

## Restoring
```
AGE_IDENTITY=key.txt infra/backup/restore.sh /backups/ega-connect-<date>.dump.age postgresql://…/restored
```
It checks the checksum, refuses to write into a database that already has tables, creates the `app_user` role if needed, restores, and prints the applied migrations and row counts to compare with the live system. Point the API at the restored database only after checking those counts.

## Test the restore
Restore into a spare database once a month and record the date and counts. Last tested: 18 December 2026 on the development copy — 13 organisations, 105 audit events and 2 content items matched, and database permissions were intact.

## After a privacy erasure
Backups taken before an erasure still contain the erased data until they age out (30 days, monthly copies 12 months). Say this in the privacy policy. If a backup is ever restored, re-run the erasures completed since that backup (they are listed on the Privacy requests page under "Show answered requests too").
