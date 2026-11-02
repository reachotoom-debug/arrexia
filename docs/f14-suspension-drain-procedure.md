# F14 maintenance suspension and drain

See `f14-reviewed-production-baseline.md` for the reviewed saved-catalog baseline,
its exact reconstruction limits and mandatory administrative freeze. Existing
production state must not be changed to match the former synthetic fixture.

Proposal and disposable rehearsal only. Production/QA has not been inspected or
changed. This procedure does not authorize a deployment or a production action.

Use `f14-operator-release-steps.md` for the target/expected-result/stop-condition/
production-change checklist and catalog preflight instructions. Its runner
original inspection found no runner/history integration; the later
`f14-runner-bookkeeping.md` supplies the locally rehearsed F14-only runner.
Actual production ledger compatibility and operational approval remain required.

## Decision

| Approach | Coverage and tradeoff | Decision |
| --- | --- | --- |
| Pause Vercel/cron or hide imports | Does not stop direct RPC/SQL, alternate workers or in-flight transactions | Insufficient |
| Revoke EXECUTE; privately restore the approved ACL for the guard and revoke again before commit | Smallest for a proven service-only caller graph; does not deny an owner-executed wrapper, owner runtime caller or unexpected grantee | Not the all-path recommendation |
| Committed rejecting function body; privately restore the actual captured baseline, run the unchanged guard, and re-gate before commit | Blocks canonical calls regardless of caller privilege; adds temporary function definitions and explicit migration-runner coordination | Recommended |

No new forward migration, relaxed ACL allowlist, ownership change or production
permission change is proposed. The F14 migration and financial implementation
stay unchanged. The gate is an operational function replacement, not an
application setting or a permanent alternative baseline accepted by the guard.

## Required target and path census

Before claiming suspension, identify the database/cluster, deployment and exact
canonical signature, capture the actual function definition and security
metadata as described in `f14-release-and-rollback.md`, and enumerate:

- Every payment-import overload and alternate importer, RPC/API/server action,
  worker, direct SQL caller and wrapper. Current source has one application
  execution entry in `app/[workspaceId]/settings/import/actions/payments.ts`,
  which calls the canonical RPC through service_role. That is not a census of
  a live deployment or external consumers.
- Runtime roles, role memberships, owner/superuser/DDL capabilities, execution
  grants and both incoming and outgoing catalog dependencies. Catalog text and
  pg_depend searches do not prove the absence of dynamic SQL callers.
- Any route that writes imported payments without entering the canonical
  function. Unknown overloads, alternate implementations, direct-write import
  paths, uninspectable callers or inability to gate a discovered path mean
  **NO-GO**. Do not assume the canonical gate covers them. A separate reviewed
  suspension design would be required for those paths.

The admitted target has the one known canonical importer. SQL/owner-executed
wrappers that call it are covered by its rejecting body. A trusted administrator
can always replace a gate or write tables directly; restrict such maintenance
and serialize all relevant DDL throughout the window. No database procedure
can promise safety against an administrator deliberately bypassing it.

## 1. Commit suspension independently

Capture the actual definition and owner/ACL/security metadata, its approved
source identity, dependencies and migration history securely. Do not copy data
or credentials. Confirm the owner-authorized operator can replace the function
without taking ownership or broadening grants.

Construct a replacement from the actual captured pg_get_functiondef header,
preserving argument/default/return types, language, security attributes and
configuration. Replace **only** its body with:

```sql
BEGIN
  RAISE EXCEPTION 'Payment imports are suspended for F14 maintenance'
    USING ERRCODE = '55000';
END;
```

Review the generated statement; do not blindly splice an unknown dollar-quoting
format or a different language. Execute this owner-authorized CREATE OR REPLACE
in a transaction and **commit separately before any migration transaction**.
It changes no ACL or owner. Verify the resulting body, function identity and
security metadata through an independent connection. Test rejection through
the actual RPC/API/SQL caller paths, including prepared calls and wrappers.
If suspension installation or verification fails, do not claim imports are
blocked or advance to migration; escalate to the authorized operator.

Preview/data reads are not payment imports and may remain available. No message,
job or application should be started as part of the suspension.

## 2. Drain, including transactions that outlive their RPC

After the suspension commit, record a database-server clock cutoff from a new
connection. Default policy: allow calls admitted before the gate to finish and
their transactions to commit within an explicitly approved deadline. Their
committed writes are real; do not undo them as part of rollout. New canonical
calls receive the maintenance error. A call admitted just before the gate may
still hold the original implementation until it returns.

Using an authorized monitoring connection, inspect every backend in the target
database with xact_start at or before the cutoff, not just sessions named
service_role or queries containing the RPC name. PostgREST may SET ROLE within
a differently named login session. Include active, idle-in-transaction and
aborted transactions, old repeatable-read snapshots and background workers.
Exclude only explicitly identified operator monitoring/maintenance transactions,
using PID and backend_start identity; do not exempt owner-named runtime sessions.
Inspect pg_prepared_xacts for the database as well. SQL PREPARE statements and
two-phase prepared transactions are different and both must be considered.
Do not capture raw query text or customer data in evidence.

Returning an RPC response is not drain completion. Require no outstanding
pre-cutoff transaction and no unresolved prepared transaction. Old connections
may remain if idle outside transactions and subsequent calls are shown to hit
the gate. In the rehearsal, a payment RPC already waiting on a fixture lock is
allowed to finish, but its open transaction and an unrelated old transaction
continue to prevent advancement.

On deadline expiry, incomplete monitoring privileges, uncertain backend identity
or an unresolved prepared transaction: **STOP and retain the committed gate**.
Do not automatically cancel/terminate sessions, force commits, or resolve
prepared transactions. Those require a separate explicit operator decision and
may have effects outside the import. Recheck the gate and drain immediately
before the migration envelope. No other operator may change definitions or ACLs.

## 3. Run the unchanged migration privately, ending gated

Use one owner-authorized transaction whose exact order is:

1. Verify the committed gate and captured security metadata are unchanged.
2. Restore the **actual captured pre-change** CREATE OR REPLACE definition within
   this transaction. Do not substitute an approved historical file for an
   unexpected capture; the unchanged guard must reject that unexpected state.
3. Execute the exact guarded F14 forward migration. Its approved body, owner,
   ACL, settings and dependency checks remain intact. Capture and verify the
   corrected definition against the reviewed migration.
4. Reinstall the same rejecting body, and verify gate, identity, owner and ACL.
5. Commit only with the gate present. Independently confirm rejection afterward.

Restored/corrected bodies are visible only to the maintenance transaction;
concurrent callers continue to see the committed gate. The rehearsal tests this
while the maintenance transaction is held open. On ANY error or disconnection,
rollback returns to the independently committed gate. Never commit a restored
baseline or a corrected-but-open importer as an intermediate step.

Use the reviewed generated F14 runner described in `f14-runner-bookkeeping.md`
for this complete envelope and its one new forward-migration receipt. It follows
the inspected October whole-file text[] convention. Do not add ad-hoc history
inserts, repair or falsify existing history.
If the runner commits between these steps, this procedure is not supported and
rollout is **NO-GO** until an approved runner plan exists.

While gated, the effective function definition is intentionally the maintenance
body. Record that operational state explicitly alongside migration completion;
do not claim the corrected importer is publicly active yet.

## 4. Deploy, accept, and explicitly reopen

Deploy the approved application revision with the gate still committed. Any
deployment failure/timeout/abandonment leaves the database gated; no finally
handler, startup hook, cron or recovery job may reopen it automatically.

Perform private synthetic acceptance in a separate controlled transaction:
verify the gate/metadata, install the verified corrected body privately, run
only approved synthetic/fake-provider checks, and reinstall the gate before
commit. On failure, rollback leaves the gate. Other sessions must remain blocked
throughout. This rehearsal verifies private invocation and isolation, not a
hydrated production UI or a hosted provider.

Only after an explicit operator go decision, approved deployment identity and
acceptance evidence, use an owner-authorized transaction to verify gate/security/
dependencies and install **only the verified corrected definition**. Verify
owner, OID, signature, settings and exact unchanged ACL before commit. A failed
precondition rolls back to the gate. Independently verify after commit that the
intended service role can execute and anon/authenticated remain denied. No
grants are added: reopening removes the maintenance body, not role isolation.

## 5. Rollback remains gated

If already reopened, commit the rejecting body again and repeat the complete
drain first. If still gated, leave it gated. An approved rollback may privately
restore the captured old definition for verification/application coordination,
but **must reinstall and verify the gate before committing**. Publishing the
old vulnerable importer is forbidden; there is no supported "reopen on old"
state. Preserve the captured old definition as restricted evidence, not an
executable public fallback.

Coordinate application-preview rollback separately. No DROP/CASCADE, historical
migration replay, migration-history repair, ownership/permission rewrite or
payment-history rewrite is part of this procedure. A subsequent safe forward
plan needs its own approval and compatible baseline review.

## Remaining production operator decisions

Confirm actual entry-point/role census and monitoring privileges; approve the
maintenance owner and DDL freeze; choose the bounded drain deadline and escalation
policy; verify backup/evidence custody; select/rehearse a runner that keeps the
whole envelope atomic; approve deployment and synthetic acceptance; nominate the
person allowed to reopen. None of these has been inferred from Vercel/cron state.

## Rehearsal scope

`scripts/tests/f14-rollout-rehearsal.test.cjs` assembles a fresh native loopback
PostgreSQL 17.11 cluster with the reviewed schema, roles and eight October
protections. It runs only the maintenance probes in `f14-rollout-probes.cjs`,
then stops the cluster and retains evidence. Four prepared-transaction slots are
enabled only in that disposable cluster to exercise two-phase drain; this is
not a proposed production setting change. An owner-executed wrapper is also a
fixture-only negative path, not a new application function.

The rehearsal uses real SQL transactions and independent connections, including
old repeatable-read and prepared callers. It simulates the database role used
by the app; it does not run Vercel, PostgREST, a hydrated UI, cron or providers.
Deployment failure is represented by retaining the committed gate without a
reopen action, not by performing a deployment. The production runner and live
caller graph remain separate mandatory verification steps.
