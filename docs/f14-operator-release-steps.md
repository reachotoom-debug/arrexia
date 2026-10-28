# Controlled presentation/F14 operator package

Prepared locally on 2026-10-29. No production/QA connection or SQL execution was
performed for this package. The instructions below describe future, separately
authorized operations. Credentials, connection strings and production captures
must never be placed in this repository or pasted into the release report.

## Current release gate: production migration runner is NOT established

Static inspection found:

| Source inspected (not executed) | Transaction envelope | Migration-history bookkeeping |
| --- | --- | --- |
| `scripts/tests/f14-rollout-rehearsal.test.cjs` and `f14-rollout-probes.cjs` | Each `sql` call invokes `psql -X -v ON_ERROR_STOP=1`; explicit BEGIN/COMMIT in one call stays on one connection. The asynchronous maintenance session also remains on one connection. | None. The fixture does not model Supabase's migration ledger. This is rehearsal tooling, not a production runner. |
| `scripts/tests/run-production-verification.cjs` | Launches local tests/type checks/build modes with synthetic environment and network guard. | None; not a deployment/migration runner. |
| `scripts/tests/freeze-production-candidate.cjs` | Creates source/evidence manifests; not a database runner. | None. |
| `package.json` | Contains local Supabase start/reset commands; no controlled production forward-migration command. | Production behavior is not established by those commands. Never use reset for this rollout. |
| `scripts/db/paddle-read-only-preflight.cjs` | Read-only HTTP inspection for another scope; not selected or run here. | Reads history, does not maintain it. |

No production runner, pinned CLI version or transaction/bookkeeping contract was
selected in the reviewed files. In particular, do not assume `supabase db push`,
Dashboard SQL execution, or an ad-hoc psql file can bracket the migration with
the required restore/re-gate steps AND update the ledger atomically.

**STOP before installing production suspension until an owner approves a runner
plan and its isolated rehearsal.** That rehearsal must prove same-connection
restore -> exact migration -> normal history write -> re-gate -> commit, rollback
of all those steps on error/disconnect, and the final committed gate. It must
also prove the ledger records only the new F14 version once. No manual history
INSERT/UPDATE, repair command, historical replay or invented ledger implementation
is supplied here. Normal history is a requirement, not a verified feature of the
current tooling. The existing seven-case rehearsal proves function/concurrency
behavior, not that missing runner integration.

## Release identity and operator artifacts

- Application/migration integration parent:
  `20e2b957ed8e05166a36b00888d963b4d9a5e67e`.
- Release revision: the full SHA of the `docs: finalize controlled payment import
  rollout` commit delivered with this package. Copy that SHA into the release
  ticket; do not resolve an unrelated branch's moving HEAD at deploy time.
- New migration: `20261028120000_payment_import_rejected_row_capacity.sql`.
- Approved baseline: `scripts/tests/fixtures/f14-approved-baseline.json` and the
  unchanged guarded migration. CRLF/LF and outer importer-body whitespace are
  accounted for; do not add alternative approved hashes to get past a mismatch.
- Before approval, use `git diff <integration-parent> <release-SHA> --` and
  confirm only the reviewed documentation/tooling/query files differ. Confirm a
  clean tracked checkout and exclude tmp/, dependencies, .env files and outputs.

After authorized read-only capture, create/review the following schema-only
artifacts in an access-controlled operator directory OUTSIDE Git. Do not create
them by querying customer tables:

1. `preflight.txt`: complete catalog report, target identity and timestamp.
2. `captured-before.sql`: actual canonical pg_get_functiondef output, terminated
   with a semicolon. Preserve the actual capture, not a historical substitute.
3. `security-before.json`: OID, signature/defaults, owner, raw/expanded ACL with
   grant options/grantors, effective callers, language, security/configuration.
4. `dependencies-before.txt`: full explicit dependency definitions, fingerprints,
   incoming/outgoing dependencies, plus approved ledger versions/names separately.
5. `gate.sql`: same captured CREATE OR REPLACE header with only the body changed
   to the rejecting body below. Stop if the header/quoting/language is not the
   reviewed canonical form. No ALTER OWNER/GRANT/REVOKE statements.
6. `corrected.sql`: exactly the CREATE OR REPLACE statement inside the reviewed
   migration's `$f14_replacement$` block. Extract it offline; review byte/body
   identity. This is for private acceptance/reopening, NOT a substitute for the
   complete guarded migration and its normal history handling.
7. Runner-owned envelope and reviewed verification assertions: a runnable artifact
   is NOT available until the runner blocker above is resolved. Assertions must
   abort before COMMIT on gate/body/owner/ACL/OID/dependency mismatch.

Rejecting body (review-only; use the actual captured header):

```sql
BEGIN
  RAISE EXCEPTION 'Payment imports are suspended for F14 maintenance'
    USING ERRCODE = '55000';
END;
```

## Operator sequence

All identifiers and private artifact paths must be filled and approved before an
operation. A placeholder is a STOP condition, not a default target. Owner means
the approved existing `postgres` function owner, not a new ownership assignment.

| Step / target | Exact action | Expected result | Stop condition | Changes production? |
| --- | --- | --- | --- | --- |
| 0. Local release + dashboards | Record release SHA; independently record production Supabase project reference, database identity/endpoint label and Vercel team/project/domain/deployment identity. Record QA/local identities to exclude. Review runner proof and backup/evidence custody. | One explicitly identified production target and approved release; runner blocker resolved. | Unknown identity, moving source, unapproved runner, conflicting environment, missing backup/approval. | No; read-only dashboard/local inspection. |
| 1. Production read-only session | Run the entire catalog-only file `scripts/db/f14-catalog-preflight.readonly.sql` using an existing authorized read-only connection, with stop-on-error. Verify read_only=on, primary target and complete results. | Exactly the known importer signature; expected body/owner/ACL/settings and explicit dependencies; adequate monitoring visibility. | Any error, missing data, replica/wrong project, overload, unexplained definition/ACL/DDL hook/dependency difference or incomplete visibility. Do not normalize it. | No persistent changes; read-only transaction ends ROLLBACK. |
| 2. Production capture + local private directory | Save the actual definition, security/dependency reports and approved target identity. Separately inspect version/name ledger metadata after confirming table/column existence (query below). Complete external caller/worker/manual-SQL census; review generated gate/corrected artifacts and assertions offline. | Actual pre-change capture is recoverable and matches approved source; no uncontained import path. | Dynamic/external caller or alternate direct-write import path cannot be accounted for; unreviewed artifacts or unexpected ledger state. | No production changes; writes only private local evidence. |
| 3. Production owner session | Begin transaction; recheck target, actual captured definition and owner/security metadata; run reviewed gate.sql; run aborting assertions for gate body + same OID/signature/owner/ACL/config; COMMIT. In a NEW connection verify the gate and approved controlled empty-call rejection (SQLSTATE 55000). | Canonical importer is committed as rejecting; all inventoried caller paths are suspended. | Statement/verification failure or bypass. ROLLBACK if not committed; do not claim suspension. If committed, leave gate intact and escalate. | YES: operational function body only; no grants, ownership, data or history change. Controlled probes invoke the gate, not customer imports. |
| 4. Production monitor | After gate commit, record server cutoff; poll the metadata-only drain queries below in fresh READ COMMITTED/autocommit snapshots; require zero old transactions and zero unresolved prepared transactions. Record explicitly excluded operator PID/backend_start identities. | Admitted calls AND their transactions have finished; no old snapshot can continue the old implementation. | Deadline, hidden/uncertain backends, active/idle/aborted old transaction or prepared transaction. Leave gate; escalate. | Monitoring: no. Admitted calls may finish/commit their own existing work under the approved policy. |
| 5. Production owner + APPROVED runner | Recheck target, gate, drain and security. In ONE transaction: restore captured-before.sql privately; execute exact guarded forward migration; verify corrected body/metadata/dependencies; perform runner's normal ledger bookkeeping; reapply gate.sql; assert gate + unchanged security + expected ledger state; COMMIT. Independently verify gate and recorded new version. | Only the new F14 migration is normally recorded; gate remains effective; other sessions never see private original/corrected bodies. | Runner not proved, intermediate commit, any guard/history/assertion error, disconnect or missing final gate. ROLLBACK entire envelope; committed gate from step 3 remains. | YES: private DDL, final gate and runner-owned history. NO payment-history rewrite. This step is BLOCKED until runner proof exists. |
| 6. Exact approved release -> recorded Vercel project | Use the approved deployment method from a clean checkout of the recorded final release SHA, excluding local artifacts/credentials. Record candidate deployment ID and source/build identity; verify before production-domain promotion using that approved workflow. Keep gate active. | Exact integration application revision deployed/promoted to the intended target; gate still verified. | Unknown team/project, dirty/ambiguous source, unexpected migrations/hooks/jobs, failed build/deploy or missing source attestation. Leave gate. | YES: application deployment/promotion only; no cron/config/provider changes authorized by this runbook. The actual hosting command/workflow must be selected by the operator, not guessed. |
| 7. Production owner private acceptance | Begin transaction; verify gate + metadata; install reviewed corrected.sql privately; SET LOCAL ROLE service_role; perform only the approved empty dry-run probe below; RESET ROLE; reapply gate.sql; assert gate and metadata; COMMIT. Observe independent callers remain gated throughout. Retain prior isolated financial proof. | Approved role reaches corrected implementation privately; no customer rows read/written; public gate remains. | Any assertion/probe/isolation failure: ROLLBACK; deployment acceptance failure leaves gate. No claim of hydrated-workflow coverage. | YES: temporary private DDL ending gated; probe itself returns before data access. |
| 8. Production owner, explicit GO | Recheck exact deployed release, recorded acceptance, gate, baseline security and dependencies. In ONE transaction install only reviewed corrected.sql; aborting assertions check body + same OID/signature/owner/ACL/config/dependencies; COMMIT. Independently verify intended role access and anon/authenticated denial. | Only the verified corrected importer becomes active; no access granted beyond existing roles. | Missing GO, mismatched gate/revision/metadata, failed assertion. ROLLBACK retains gate. Do not retry by restoring the old vulnerable body. | YES: removes maintenance body, reopening imports. No grants/ownership/history/data rewrite. |
| 9. Production rollback if separately approved | If open, commit gate again and repeat drain. Keep gate during application-preview rollback. Any captured-old-definition verification stays private and MUST reapply gate before commit. Verify identity/security/dependencies independently. | Vulnerable importer never published; failed rollout remains suspended. | Unapproved rollback, missing drain, unknown subsequent changes or inability to prove gate. Escalate; no automatic recovery/reopen. | YES: gate/private DDL and separately approved application rollback. Never DROP/CASCADE, repair history or rewrite payments. |

Step 2 history-only query, separate from the catalog-only file, after the
catalog confirms this exact table/columns and access is approved:

```sql
BEGIN TRANSACTION READ ONLY;
SELECT version, name FROM supabase_migrations.schema_migrations ORDER BY version;
ROLLBACK;
```

No ledger `statements` column is collected. Compare with the approved eight
October versions and absence of new F14 version before rollout; after step 5
expect the new F14 version once. History equality alone is not schema equality.

Step 7 probe, ONLY in the approved private acceptance envelope (never preflight):

```sql
SET LOCAL ROLE service_role;
SELECT public.rpc_import_payments(NULL, '[]'::jsonb, true);
RESET ROLE;
```

Expected JSON: ok=true, dry_run=true, rows_received=0, inserted=0, skipped=0,
errors=0, results=[]. Assert it; do not treat returning any JSON as success.
It exits before financial/import execution and is not new evidence for F14.
Real UI/sending/provider checks are not authorized by that probe. Do not create
synthetic customer records in production without a separate approved plan.

## Drain policy, recommended deadline and queries

**Recommend 10 minutes from the confirmed gate commit, requiring explicit
operator approval.** It is a conservative operational proposal, not a measured
normal import duration or a promise. Approve a different bounded window based
on observed import/transaction duration before starting, not silently on expiry.
At expiry STOP, keep the gate, and seek a decision. No automatic pg_cancel_backend,
pg_terminate_backend, COMMIT/ROLLBACK PREPARED or forced transaction completion.

- Import-related: an admitted function can finish under the old implementation;
  wait for its outer transaction to end, even after the RPC response. That work
  may commit. The operator must approve this allow-completion policy.
- Unrelated: all pre-cutoff transactions still count conservatively, including
  old repeatable-read snapshots, idle/aborted transactions and workers. A pooled
  login name or current query text cannot prove that it never cached/called the
  importer. Resolve uncertainty by waiting or escalation, not a query-name filter.
- Two-phase prepared: may have no live backend; inspect pg_prepared_xacts
  independently. Resolution requires its transaction owner and separate approval.
- SQL PREPARE: a cached statement is not a two-phase transaction. The rehearsal
  showed it hits the gate; pg_prepared_statements only describes the observer's
  session and is not a database-wide caller inventory.

Immediately after the gate commit, a NEW connection records the cutoff:

```sql
SELECT clock_timestamp() AS gate_cutoff, pg_backend_pid() AS observer_pid;
```

For each poll use a new autocommit/read-only transaction, then end it; a new
statement inside a long-running monitoring transaction is not sufficient
because activity/statistics snapshots can be cached. Substitute ONLY the recorded
timestamp below; it is not a credential. Do not reuse a repeatable-read preflight
transaction for polling. Observe all rows; exclude only documented monitoring/
maintenance PID + backend_start pairs. No blanket exclusion for owner logins.

```sql
SELECT pid, backend_start, xact_start, state, backend_type,
       wait_event_type, wait_event
FROM pg_catalog.pg_stat_activity
WHERE datname = current_database()
  AND pid <> pg_backend_pid()
  AND xact_start <= TIMESTAMPTZ '<RECORDED_GATE_CUTOFF>'
ORDER BY xact_start, pid;

SELECT count(*) AS unresolved_prepared_transactions,
       min(prepared) AS oldest_prepared_at
FROM pg_catalog.pg_prepared_xacts
WHERE database = current_database();
```

Do not collect query text, client addresses, parameter values or prepared GIDs
in the report. Missing/hidden xact_start/state is not a zero count: require full
pg_read_all_stats-equivalent visibility and track_activities=on beforehand.
Document any background/maintenance exclusion; if it could run the importer or
retain an old snapshot relevant to it, it is not excludable.

## Limits and handoff

The catalog query contains only built-in catalog inspection, never an import
invocation or customer-table scan. Static wrapper/name/dependency discovery
cannot prove absence of dynamic SQL, external callers, other databases, uploaded
older application code or direct table-write importers. Obtain an owner-signed
caller/role census. Superusers/DDL-authorized administrators can bypass any gate;
the maintenance freeze must prohibit such bypass, not claim to prevent it.

The SQL query is statically reviewed only; it was not executed or server-parsed
in this task. Runtime compatibility and target results remain unverified. The
existing synthetic evidence is `D:/arrexia/f14-rollout-qUlPOa/result.json` (7/7,
cluster stopped); no production runner/history claim follows from that result.
