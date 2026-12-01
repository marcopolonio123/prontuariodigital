# Incremental document backups on the VPS

Run `ops/backup-documents.mjs` with Node 22 as root under
`flock -n /run/mydoctor-backup.lock`. The same lock is used by the scheduled
database backup. Install the script separately from the web application; no
application restart or schema migration is needed.

Existing root-only configuration files are reused:

- `/etc/mydoctor/backup-documentos-r2.json`: source `endpoint`, `region`,
  `accessKeyId`, `secretAccessKey`, and `buckets` array containing
  `mydoctor-documentos` and `mydoctor-homologacao`. Read-only object credentials.
- `/etc/mydoctor/backup-r2.json`: destination `bucket`.
- `/etc/mydoctor/backup-rclone.conf`: destination remote `r2backup`.
- `/etc/mydoctor/backup-age.pub` and `backup-age.key`: existing encryption keys.

Requires `age`, `rclone`, and the AWS SDK installed under
`/opt/mydoctor/app/server/node_modules`. No credentials are accepted as CLI
arguments. Root-only local state lives in
`/var/lib/mydoctor-backup-documentos/current.json`.

The S3 listing includes zero-byte directory marker objects, Unicode names,
and original physical keys. New or changed objects are downloaded individually,
checked against size and a plain MD5 ETag where available, encrypted with age,
uploaded to a random backup key, downloaded, decrypted and SHA-256 compared.
The destination ciphertext is also compared byte-for-byte by SHA-256.
Rclone's `--s3-no-head` upload option addresses the observed R2 post-upload
HEAD incompatibility; it does not replace independent verification.

Unchanged objects with a standard MD5 ETag are reused if the recorded encrypted
object is still listed at the expected size. This is an existence check, not
a fresh full read of every reused version on each run. Periodic restoration
tests remain necessary. Non-MD5 ETags are conservatively downloaded again.

Each successful run publishes an encrypted JSON catalog under
`documentos/incremental/catalogos/`. Each entry records source bucket, exact
key, size, ETag, modification date, SHA-256, encrypted object key and size.
Encrypted file objects are under `documentos/incremental/objetos/`.
The catalog is also downloaded, decrypted and verified before local state is
atomically replaced. Preserve the age private key independently of the VPS.

For restoration, download and decrypt the desired catalog, then download and
decrypt each referenced object, checking its plaintext SHA-256 and size.
Restore the exact bucket/key recorded in the catalog, including directory
markers. Prefer an isolated bucket; never blindly overwrite the live bucket.
Treat catalog paths as untrusted if restoring to a local filesystem.

The source listing is compared before and after the run. A detected change
aborts catalog publication; already uploaded objects remain harmless orphans.
No source delete, destination delete, retention pruning, or database mutation
is implemented in this script. The initial full document backup is preserved.

**Retention:** `ops/backup-documents-retention.mjs` implements the agreed seven-day
window for this incremental namespace only. Run it under the same backup lock,
after successful backups. Default mode is a read-only simulation; `--apply`
enables deletion. It decrypts and validates every catalog before planning any
deletion. It preserves catalogs newer than seven days by either creation or
remote modification time, the newest catalog, and the current local catalog.
Every version referenced by a retained catalog is protected regardless of age.
Only unreferenced objects older than seven days can be deleted. The source
buckets and initial full archive are never deletion targets.

Missing or size-divergent required objects, bad dates, unknown objects under
the managed prefix, unreadable catalogs, incomplete listings, or a divergent
local state abort cleanup. A current backup from the past 36 hours is required.
The remote inventory is rechecked before applying a plan. Expired catalogs
are deleted first, then obsolete versions; a catalog deletion failure prevents
object deletion. Use one VPS writer and the shared lock; this is not a
cross-server distributed locking protocol. Database dump retention is separate.
The local current catalog is replaced atomically, not accumulated daily.

Retention tests: `node --test ops/backup-documents-retention.test.mjs` checks
old referenced baselines, historical references, recent uploads, seven-day
boundaries, orphan grace periods, missing objects, invalid catalogs/state,
clock anomalies and isolation from unrelated namespaces. These test planning
logic; real R2 deletion remains gated by installation and a reviewed dry run.

**Consistency:** these are independent document snapshots, not an atomic
point-in-time snapshot coordinated with PostgreSQL. Concurrent database writes
or application garbage collection can require application-level coordination
for an exact database-plus-documents recovery point. No such guarantee is made.

Local tests: `node --test ops/backup-documents.test.mjs` cover first upload,
Unicode and empty folder markers, unchanged reuse, same-size modification,
source deletion preserving old backups, missing destination, non-MD5 ETags,
checksum mismatch, concurrent inventory change, and upload failure. They mock
transport/encryption; the first VPS run must independently exercise real R2
and age. The script processes one file at a time but holds inventories in
memory; rclone JSON output is capped at 64 MiB and fails closed above that.

Empty plaintext compatibility: age 1.1.1 may exit successfully without creating
its `-o` output for zero-byte plaintext. The decrypt helper first creates an
exclusive mode-0600 temporary file. It still requires successful decryption and
independent SHA-256 verification. The regression test runs real age for empty
and binary content and rejects wrong identities and damaged ciphertext. Enable
it with `MYDOCTOR_TEST_AGE=/absolute/path/to/age node --test ops/backup-documents.test.mjs`.
