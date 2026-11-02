# F14 release baseline and rollback proposal

See `f14-reviewed-production-baseline.md` for the reviewed saved-catalog baseline,
its exact reconstruction limits and mandatory administrative freeze. Existing
production state must not be changed to match the former synthetic fixture.

This is a proposal for a separately authorized rollout, not an instruction to
operate production now. Saved October 29 and November 2 catalog evidence was reviewed locally; no live connection was made.
The October corrections stay in place. No historical migration is replayed.

The concrete operator checklist and inspected runner limitations are in
`f14-operator-release-steps.md`. The package includes a catalog-only read-only
preflight query. `f14-runner-bookkeeping.md` now defines the locally rehearsed
F14-specific atomic bookkeeping runner. The actual production ledger contract,
target/caller census and separate operational approval remain preflight gates.

## Approved baseline and forward safeguard

The importer behavior originates at commit
`d04a697756c577b4212881646df023d691dfb8fb` in
`supabase/migrations/20260826120000_rpc_import_payments_lifecycle_hardening.sql`.
The dependency baseline reconstructs that schema-only input, two reviewed invoice
RPC prerequisites and all eight October corrections, with only the exact saved-
catalog differences documented in f14-reviewed-production-baseline.md. The
approved manifest now records the reconciled saved-catalog fingerprints. This
is not an assertion about current live state.

The new migration checks the canonical signature and absence of unexpected
overloads, the approved body, owner `postgres`, language, defaults, return type,
security properties, configuration, execution ACL including grant options and
grantors, effective API-role access, and selected October write protections.
It checks the explicit importer/view dependencies: payments, invoices, clients,
workspaces, settings, workspace_members, invoice_items, invoices_view,
payments_view, auth.uid, auth.role and workspace_business_date. Relation
fingerprints include columns/generated expressions, constraints, indexes,
enabled triggers and their functions, policies, view definitions and RLS flags.
PL/pgSQL table references are not fully recorded by pg_depend; the explicit
inventory is intentional. It is not a fingerprint of every Supabase object.

Only CRLF versus LF and outer ASCII whitespace in the importer body are
normalized. The pg_get_functiondef wrapper is not used for body comparison.
Internal whitespace, comments, strings or code edits are not silently accepted.
Dependency deparser/version differences can also cause rejection. Such a
rejection requires reviewing actual source/catalog differences; do not add an
alternative hash, normalize arbitrary SQL, or bypass the guard during rollout.
An MD5 here is a deterministic mismatch check, not an adversarial attestation.

Validation and replacement are one atomic DO statement. A preflight error names
the mismatched category or dependency and prevents replacement, even if the
runner continues after errors. No owner/grant changes are made. Serialize other
schema changes during rollout; the guard is not a substitute for operational
DDL coordination. Confirm target identity, PostgreSQL compatibility, migration
runner behavior, owner-authorized execution and backup arrangements first.

## Capture actual pre-change evidence

Before any approved production change, capture the actual target database and
deployment identity, timestamp, migration history, and the following function
catalog evidence through authorized read-only inspection:

```sql
SELECT p.oid, p.oid::regprocedure AS signature,
       pg_get_functiondef(p.oid) AS definition,
       pg_get_userbyid(p.proowner) AS owner,
       p.proacl, p.prosecdef, p.proconfig, p.prolang,
       p.prorettype, p.proargtypes, p.proargnames,
       pg_get_expr(p.proargdefaults, 0) AS defaults
FROM pg_proc p
WHERE p.oid = 'public.rpc_import_payments(uuid,jsonb,boolean)'::regprocedure;
```

Also capture expanded ACL grantors/grantees/grant options, effective EXECUTE for
actual caller roles, relevant role memberships and owner/superuser privileges,
both incoming and outgoing pg_depend entries, and the definitions/security
metadata in `scripts/tests/fixtures/f14-baseline-catalog.sql`. Record full
definitions as well as hashes for diagnosis and restoration. Capture actual
relation/column privileges separately, not just the selected migration checks.
Store reviewed schema-only evidence securely; exclude credentials and records.
Verify that the function and preview correction match the approved release.
Do not substitute the historical SQL file for this actual pre-change capture.

## Suspension and migration envelope

Use the selected procedure in `f14-suspension-drain-procedure.md`. Commit a
rejecting canonical function body without changing owner or ACL, then drain
pre-gate transactions. No application disable flag is assumed. The rejecting
body also covers owner-executed wrappers and unexpected execution grantees;
an ACL-only gate does not provide that coverage.

Inside one owner-authorized maintenance transaction, privately restore the
actual captured pre-change definition, run the unchanged fail-closed F14
migration, and reinstall the rejecting body before commit. Unexpected captured
code or privileges still fail. Other sessions never see the privately restored
or corrected implementation. The runner must support this complete envelope
with its normal migration bookkeeping; otherwise rollout is NO-GO.

Deployment and private synthetic acceptance happen while the committed gate
remains active. Only an explicitly approved reopening transaction publishes
the verified corrected definition, with original owner, identity and privileges.

## Rollback only if separately approved

Commit suspension again if already reopened, and repeat the full drain.
Restoring an old definition may happen privately for verification, but the
rejecting body must be restored before committing. The vulnerable importer
must never become publicly available. Coordinate application-preview rollback
separately and retain the gate after failure. A subsequent safe forward plan
requires its own compatible baseline review and authorization.

Never DROP/CASCADE the function, replay the whole historical migration, repair
migration history, or rewrite payment history. Restoring a definition does not
undo previously committed payments. Any data investigation/reconciliation is a
separate authorized task.

## Disposable verification

`scripts/tests/f14-payment-import-safeguards.test.cjs` always creates a new native
loopback PostgreSQL cluster from the reviewed source assembly. Its probes use
new template clones within that disposable cluster, exercise mismatch rejection
and a captured-definition rollback with execution suspended, and stop the cluster.
It does not connect to an existing database or repeat the financial suite.
The previously verified 13 financial cases remain evidence only while the
corrected function body and preview implementation are unchanged.
