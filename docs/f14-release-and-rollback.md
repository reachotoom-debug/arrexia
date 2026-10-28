# F14 release baseline and rollback proposal

This is a proposal for a separately authorized rollout, not an instruction to
operate production now. No production catalog has been inspected by this work.
The October corrections stay in place. No historical migration is replayed.

## Approved baseline and forward safeguard

The approved importer is the definition at commit
`d04a697756c577b4212881646df023d691dfb8fb` in
`supabase/migrations/20260826120000_rpc_import_payments_lifecycle_hardening.sql`.
The dependency baseline is the retained schema-only input, the two reviewed
invoice RPC prerequisites and the eight October migrations listed in
`scripts/tests/financial-security-migration-set.cjs`. Their source hashes and
the explicit dependency fingerprints are recorded in
`scripts/tests/fixtures/f14-approved-baseline.json`. These are derived from that
source assembly, not from an assumed current production catalog.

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

## Suspending imports is a rollout prerequisite

No dedicated application payment-import disable switch has been established.
Hiding the import page is insufficient. The current payment-import action calls
the service-role-only importer directly in
`app/[workspaceId]/settings/import/actions/payments.ts`.

An existing enforceable PostgreSQL control is the function EXECUTE ACL. In the
disposable test, revoking EXECUTE from service_role prevents its invocation.
Using that control in production would be a separate, explicitly authorized
operational action, not part of this forward migration. Before selecting it,
confirm the real execution roles and all callers, ensure they cannot inherit
owner/superuser/other execution rights, verify permission denial, and drain
already running imports. REVOKE does not cancel an in-flight function call.
Owner/admin calls must also be prohibited operationally during the suspension.
If an enforceable, approved suspension and drain procedure cannot be established,
**rollback must not proceed**. Do not change subscription entitlements to fake
an import-disable mechanism.

## Rollback only if separately approved

1. Suspend and drain payment imports using the approved control above. Capture
   both the original pre-change ACL and the intentional suspended ACL. Restoration
   reintroduces F14; keep imports suspended after restoring the old function.
2. Confirm the current corrected function is still the reviewed version. Stop
   on subsequent unrelated changes or dependency drift; do not overwrite them.
3. Under the original owner (`postgres`) or an explicitly authorized role able
   to act as that owner, restore **only** the captured CREATE OR REPLACE FUNCTION
   statement in a transaction. Ensure the captured statement is terminated before
   any following SQL. Preserve the same signature, function identity, owner and
   dependent objects. Do not change ownership to make restoration convenient.
4. Before commit, compare body, signature, security settings, original owner,
   dependency definitions/incoming dependencies and function OID with the capture.
   Verify privileges against the intentional suspended ACL: service_role must
   remain unable to execute, as must anon/authenticated. Preserve any suspension
   revocation; CREATE OR REPLACE must not restore execution grants automatically.
   Abort the transaction if a check fails. Repeat read-only verification through
   a separate connection after commit.
5. Coordinate any application-preview rollback as a separate reviewed release.
   It neither suspends RPC access nor rolls back database writes. Keep imports
   closed while the old vulnerable importer remains installed.
6. Reopening imports requires a separately approved safe forward plan and a
   fresh baseline review. The guarded forward migration intentionally will not
   accept a suspended ACL or an already-corrected body. Do not bypass it or
   temporarily reopen imports to satisfy its baseline check.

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
