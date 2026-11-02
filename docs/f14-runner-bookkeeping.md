# F14-specific gated operator runner

See `f14-reviewed-production-baseline.md` for the reviewed saved-catalog baseline,
its exact reconstruction limits and mandatory administrative freeze. Existing
production state must not be changed to match the former synthetic fixture.

Local review package only. No production/QA connection or existing database was
used. This is a local source checkpoint, not production authorization. The financial
importer and preview are unchanged. Only the forward migration baseline checks
now reflect the specifically reviewed saved catalog; its replacement body is unchanged.

These runner changes are based on integration parent
`4ead0d8158c3182a880bdec6648703df2c1b3bc8`. Record the full runner checkpoint SHA
reported with this package and review/freeze its generated artifact hashes
separately before authorization. A local commit does not establish production readiness.

## Historical evidence and supported contract

Read, never execute or rerun:

- `D:/arrexia/arrexia/tmp/release-approval-package/apply-approved-eight.sql`:
  explicit BEGIN/COMMIT, timeouts, locking and eight direct
  `INSERT INTO supabase_migrations.schema_migrations(version,name,statements)`
  operations. Each stores one complete migration file in a one-element text[].
- `D:/arrexia/arrexia/tmp/release-approval-package/verify-release.readonly.sql`:
  read-only assertions of the eight recorded versions and effective protections.

Those references establish the column names and whole-file statement convention,
not the actual current ledger DDL or production state. The new runner supports
ONLY a regular, non-RLS ledger with exactly `version text`, `name text`,
`statements text[]`, a non-deferrable valid primary key on non-null version,
and no enabled user triggers. It reads catalogs and aborts on any mismatch;
it never creates/alters the production ledger or grants missing rights.
The synthetic fixture models that explicitly stated contract, not an observed
production catalog. Live read-only confirmation is still required.

Bookkeeping is a single new forward-migration receipt, following the historical
format. It is not migration-history repair. It stores only the unchanged F14
migration text (LF-normalized), not the baseline/gate/operational envelope, and
does not split the file into separate statements. No old migration is executed
by this operator script. Existing October receipts are read as prerequisites
and remain untouched.

## Build offline after authorized capture

First complete the target/caller/backup/approval checks, capture the actual
approved baseline, commit the rejecting gate and complete drain using the
operator checklist. Do not build from a historical substitute for a mismatched
live capture. Generate the package before the maintenance window; these builder
commands are LOCAL FILE OPERATIONS ONLY:

```text
node scripts/db/build-f14-gated-runner.cjs <REVIEWED_CAPTURED_BEFORE.SQL> <NEW_PRIVATE_OUTPUT.PSQL>
```

Fill both paths explicitly; keep captured schema-only artifacts outside Git.
The builder accepts the approved canonical pg_get_functiondef form and body,
rejects extra SQL/unexplained changes, embeds the exact current guarded migration,
and refuses to overwrite either output file. Review the self-contained output
and adjacent SHA256 manifest. No credentials, database URLs or environment
files are inputs. Freeze/approve the resulting bytes and source revision.

`scripts/db/f14-apply-gated.template.psql` is a TEMPLATE, not the runnable package.
The generated output is the operator script. Running the unbuilt template fails
closed; do not fill it by hand or replace its assertions with comments.

## Production operator execution, only after separate approval

Target: the independently identified production primary database, through the
approved existing function owner `postgres`. Requires ledger SELECT/INSERT and
lock rights already held by that role. No ownership/privilege changes are made.
Use a FRESH psql 17 connection, no psqlrc, no surrounding transaction, no
`--single-transaction`, no dashboard partial execution and no pipeline that
ignores psql's exit code. An explicit protected connection selector is mandatory;
never rely on localhost/default database selection. Do not put credentials in
shell history or this repository.

```text
psql -X --set=ON_ERROR_STOP=1 --dbname=<APPROVED_PROTECTED_CONNECTION_SELECTOR> --file=<REVIEWED_GENERATED_OUTPUT.PSQL>
```

The script itself sets ON_ERROR_STOP on, even if the caller supplies off. Its
single transaction does all of the following, with no external file includes:

1. Acquire an F14 transaction advisory lock and a ledger write-serialization lock
   (10-second lock timeout, 120-second statement timeout). Validate the ledger
   contract, owner access, existing committed gate and approved function metadata.
2. Reject ANY existing F14 version, including an identical successful receipt;
   reject the same name under another version. No ON CONFLICT/UPDATE/resume path.
3. Restore the approved actual captured baseline privately. Run the unchanged
   fail-closed migration and verify the corrected body before bookkeeping.
4. Insert exactly `20261028120000`, `payment_import_rejected_row_capacity`,
   `ARRAY[complete_migration_file]::text[]`. Assert exactly that receipt.
5. Reinstall the rejecting gate. Assert same function OID, owner, exact ACL,
   signature/defaults/security settings and explicit dependency fingerprints.
6. COMMIT, then print `F14_MAINTENANCE_COMMITTED_IMPORTS_REMAIN_SUSPENDED`.

Any SQL failure before commit aborts the complete maintenance transaction; psql
exits nonzero and disconnects, leaving the independently committed gate intact.
Do not suppress/ignore errors, manually commit a partial transaction, rerun the
October script, repair history or retry a duplicate automatically. Unexpected
live ledger columns/types or inability to lock are STOP conditions, not reasons
to grant rights or change the schema.

Connection loss during COMMIT acknowledgement is inherently ambiguous: it may
have committed the complete transaction or rolled it back. Both outcomes retain
the gate. Inspect history AND gate independently read-only; do not promise that
an uncertain acknowledgement implies an absent receipt or retry blindly.

After success, independently verify the gate, original privileges/dependencies,
unchanged October receipts and one exact F14 receipt. Keep imports suspended
through deployment/private acceptance. This runner NEVER deploys, reopens,
changes cron, sends notifications, repairs data or touches customer records.
The existing explicit reopening/rollback approvals are still required.

## Focused verification and limits

`scripts/tests/f14-runner-rehearsal.test.cjs` always initializes a fresh native
loopback cluster and the relevant effective post-October schema/roles. It creates
the explicit synthetic ledger contract and copies only historical receipt TEXT
into it; it never executes `apply-approved-eight.sql` or `verify-release.readonly.sql`.
Fixture setup assembles the eight repository protections once in this brand-new
schema, not as an operation against an existing environment.

`f14-runner-probes.cjs` executes the exact generated script bytes via psql -f,
including with caller ON_ERROR_STOP=off. Independent connections inspect commit
results, preserved old receipts, metadata and suspension. Fixture-only DDL hooks
cause errors before/after bookkeeping without modifying the operator script.
Other cases cover duplicates/conflicts, unsupported ledger type, unbuilt template
and altered gate metadata. No failure switches exist in the production runner.
The local results do not verify the actual production ledger, DDL hooks, connection
profile, caller census or operational approval. Confirm those read-only first.
