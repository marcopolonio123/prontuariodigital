# Monthly vault

`ops/backup-monthly-vault.mjs` creates a separately recoverable full monthly copy
of both PostgreSQL database dumps and the active document objects recorded by
the latest verified incremental catalog. The source catalog key is provenance
only; the vault entries reference only its own `cofre/mensal/YYYY-MM/UUID/`
namespace. Weekly garbage collection never touches that namespace.

Use the root-only existing R2 and age configuration from the daily backup.
Run with Node 22 under `/run/mydoctor-backup.lock`, after both database and
incremental document backups succeed, and before weekly retention pruning.
No web application changes, restart or database migration are needed.

For every bank, the latest automatic dump must be less than 36 hours old and
its `pg_restore --list` must succeed. The source document catalog must also be
recent, must decrypt from R2, and must agree with local protected state.
Document ciphertext objects are copied into independent random monthly keys,
then downloaded, decrypted and compared against the catalog SHA-256 and size.
Banks are age-encrypted, uploaded, downloaded and decrypted for SHA-256/size
verification. Empty folder markers use the age 1.1.1 compatibility handling.
No complete monthly manifest is uploaded until every member has passed.
The final manifest is encrypted, downloaded, decrypted and SHA-256 verified.

After a month already has a completed vault, subsequent daily invocations
recover its encrypted manifest and check all referenced object sizes/existence
without uploading another monthly copy. They do not rehash every existing
monthly object daily. A damaged or incomplete existing vault fails visibly;
it is not silently replaced. Months use America/Sao_Paulo, not the VPS UTC
calendar. Calling this from the daily persistent timer makes the first
successful daily run of each month create the monthly vault and catches up
after an outage. It does not manufacture copies for months when no backup ran.

## Retention

The monthly vault is outside the weekly seven-day rotation. Default creation
mode still never deletes anything. Separate modes `--retention-dry-run` and
`--retention-apply` plan or apply the agreed monthly retention under the same
backup lock, after successful creation/checking of the current month's vault.

Retain all completed copies for the two most recent distinct calendar months.
Also retain the newest completed copy aged at least 30 days, when one exists.
This may temporarily require three monthly copies across a short February.
A new installation cannot provide historical D-30 data until enough time has
passed; the script reports that explicitly. Every vault is protected until
both its creation time and all member remote modification dates reach 30 days.
No seven-day bucket lifecycle rule should target monthly copies.

The planner decrypts all completed manifests, validates references, requires a
current-month vault, and rejects incomplete inventory, missing objects, bad
dates or namespace crossings. Before any deletion it downloads, decrypts and
SHA-256 verifies every member of all retained vaults, then rechecks the remote
monthly inventory. Only explicit keys belonging to expired completed vaults
can be removed. It never deletes unknown files or orphan upload prefixes.
The completion marker is retired first; an interrupted deletion may leave
orphan payloads for manual cleanup. The script fails visibly on errors and
never treats unknown objects as permission for broad prefix deletion.

Tests: `node --test ops/backup-monthly-vault.test.mjs
ops/backup-monthly-vault-retention.test.mjs` cover 25 cases, including the
February D-30 gap, exact age boundaries, namespace isolation, source failures,
retained references and invalid inventories. Deletion transport is not mocked
as a live integration test; validate with a real dry run before scheduling.

This is logical separation in the backup bucket. It is not an R2 WORM retention
lock, a separately administered account, or protection from the credentials
that can delete that bucket. Encryption recovery requires the independently
preserved age private key. No additional security property is claimed.

## Restore and limits

Download/decrypt `manifesto.json.age` from the desired month. For each entry,
download/decrypt `backupKey` and verify plaintext SHA-256 and size. Database
entries are PostgreSQL custom dumps. Document entries retain exact bucket/key
including directory markers. Test restoration into isolated targets first;
never overwrite production by default. The vault reuses daily snapshots,
so it does not add atomic PostgreSQL-plus-object-store snapshot consistency.

Local tests: `node --test ops/backup-monthly-vault.test.mjs` cover separate keys,
complete membership, month timezone boundaries, empty folders, Unicode names,
failures before completion, missing objects and weekly-reference rejection.
Transport is mocked; run and verify on the VPS before scheduling.
