# Workspace customer Reply-To cutover (unreleased)

Based on released b360c2c. Category From identities are unchanged. Only invoice
delivery and the shared manual/automated reminder sender (Resend and custom SMTP)
consume workspace routing. Auth, verification/support, newsletter, subscription
billing and platform internal recipients keep their existing identities.

## Why one additive migration is necessary

The installed phase-one `rpc_workspace_reply(..., 'status', ...)` requires an
owner/admin actor from a server-authenticated session. Background jobs have no
such actor. Tables explicitly revoke service-role SELECT. Selecting an owner ID
and impersonating them would violate that interface's contract. The new
`rpc_customer_reply_address(uuid)` is a service-only, STABLE SECURITY DEFINER read
of one workspace's active address. No pending address/token is returned. Existing
table and RPC permissions and the verification lifecycle are unchanged.

`20261105090000_workspace_customer_reply_routing.sql` requires the installed
phase-one schema and installer `postgres`; it uses CREATE, not replacement, so
an existing/conflicting function stops installation. Default PUBLIC EXECUTE is
revoked in the same transaction. Only service_role receives EXECUTE. No database
was inspected or modified outside fresh synthetic fixtures during implementation.

## Authorization, fallback and failures

Both callers first load the invoice with its workspace predicate under their
existing authorized client, then resolve using the loaded invoice's workspace.
The resolver is server-only, uncached, checks the returned workspace identity,
and validates the active address. It accepts no recipient-supplied reply header.
Only explicit `address: null` for an existing workspace enables the existing
category fallback, including its configured override: billing for invoices,
collections for reminders. Missing/malformed RPC results, errors and mismatched
workspace identity fail closed, without logging addresses or SQL/provider detail.

A pending replacement, resend, expiry or cancellation does not change active
routing. Confirmation atomically replaces the verified address under the existing
lifecycle. Preparation concurrent with confirmation may legitimately use either
committed active destination; an already prepared attempt is never retargeted.

## Queue and retry boundary

Reminder rules/occurrences do not contain frozen transport headers or a reusable
provider payload. They acquire Reply-To during first dispatch preparation, before
quota reservation and `claim_reminder_delivery`. Lookup failure records an ordinary
failed outcome without acquiring the permanent claim; the existing successful-
occurrence/history logic and retry eligibility remain in place. The corrected
lookup can therefore be tried later without replaying a provider attempt.

After admission, the address is held in the same in-memory message through the
provider attempt. Permanent claims never expire, even on timeout/history failure;
repeat calls cannot resend or replace that attempt's headers. New, unattempted
scheduled reminders use the currently active address, even if scheduled before
cutover. Existing manual-day/occurrence barriers and quota behavior are unchanged.

Invoices have no new retry or idempotency mechanism in this change. Existing
route authorization and delivery-log/error handling remains authoritative. Reply lookup
occurs before PDF/public-link preparation and provider invocation. Subscription
billing's durable request payloads, frozen headers and provider idempotency keys
are untouched, including old attempts with previous platform sender identities.

## Validation and release requirements

Focused tests exercise the real invoice/reminder functions with fake providers,
two-workspace isolation, fallback, lookup-failure retry, SMTP From and permanent
claim barriers. Native database tests use the existing disposable test harness
with the complete saved schema, explicit reviewed October/F14 prerequisites and
phase-one verification, then this migration. They check service-only execution,
private-table denial, independent committed reads and lifecycle retention.
This is not a new hydrated Next/Auth/PostgREST end-to-end acceptance claim.

Before release: review migration and database-role behavior, execute the dedicated
procedure below after explicit production approval, then deploy the application
cutover and separately authorize controlled mailbox acceptance for invoice and
manual/automatic SMTP/Resend delivery. Never reuse the pinned phase-one runner to
apply this different migration. Missing new RPC fails customer sending closed,
so deployment order is a concrete release prerequisite. Hydrated routing and
real-mailbox cutover acceptance are still pending; earlier phase-one acceptance
does not establish those results. Settings describes this prerequisite explicitly.

Rollback the application to the actual prior revision while retaining all
verification/audit data and durable attempts. The additive read function may stay
installed. Do not replay reminders, rewrite frozen payloads or remove claims.
Removing the read function, if later desired, is a separate reviewed action after
all application consumers have been rolled back; never DROP CASCADE.

## Dedicated preflight and atomic installation

Migration version `20261105090000`, name `workspace_customer_reply_routing`.
LF-normalized migration SHA-256:
`48782aad9172bbdf5fd4d0d5a536c407f0459d2e2c01862de09217591756f6d3`.
Only CRLF-to-LF file normalization is allowed; SQL-body whitespace is not collapsed.

The independent builder reads the approved phase-one catalog/check fragments as
prerequisites; it never calls the old builder or runs the phase-one migration.
It requires its exact schema/security and version/name/full-statement receipt.
Only PostgreSQL 17 with the reviewed non-superuser postgres installer is supported.
API roles, effective role access, table ownership/RLS, relevant columns/constraints,
and the existing ledger's exact types/PK/RLS/user-trigger contract are checked.
Unexpected overloads, relation/type collisions, owners, function source/settings,
ACLs, missing receipts and conflicting versions/names fail without repair.
Preflight also lists enabled DDL event triggers and default ACLs for operator review.
Freeze relevant DDL, role/grant changes and manual ledger edits from preflight
through independent post-install verification. Do not disable cron or imports.

**LOCAL ONLY**, from the reviewed committed revision in this worktree:

```bash
cd /d/arrexia/workspace-reply-verification
stamp="$(date -u +%Y%m%dT%H%M%SZ)-$$"
CR_PREFLIGHT="tmp/customer-reply-preflight-$stamp.readonly.psql"
CR_RUNNER="tmp/customer-reply-install-$stamp.psql"
node scripts/db/build-customer-reply-runner.cjs --preflight "$CR_PREFLIGHT"
node scripts/db/build-customer-reply-runner.cjs --runner "$CR_RUNNER"
sha256sum "$CR_PREFLIGHT" "$CR_RUNNER"
cat "$CR_PREFLIGHT"
```

Builder outputs use exclusive creation and remain outside Git. Review complete SQL
and hashes. Obtain `CR_HOST`, `CR_PORT`, `CR_USER`, `CR_DB`, `CR_SERVER_ADDR` and
`CR_SERVER_PORT` from independently approved project/connection/catalog evidence;
never substitute fixture values. Database address/port assertions identify the
actual engine, which may differ from the connection hostname or pooler port.
Confirm the intended Supabase project separately; a matching database name alone
does not establish project identity. Keep passwords at the prompt, not in commands.

**PRODUCTION READ-ONLY, only with authorization**, fresh PostgreSQL 18 client:

```bash
CR_PREFLIGHT_LOG="$(mktemp tmp/customer-reply-preflight.XXXXXXXX.log)"
"/c/Program Files/PostgreSQL/18/bin/psql.exe" \
  -X -W -h "$CR_HOST" -p "$CR_PORT" -U "$CR_USER" \
  --dbname="dbname=$CR_DB sslmode=require" --set=ON_ERROR_STOP=1 \
  --set="cr_expected_database=$CR_DB" \
  --set="cr_expected_server_addr=$CR_SERVER_ADDR" \
  --set="cr_expected_server_port=$CR_SERVER_PORT" \
  --output="$CR_PREFLIGHT_LOG" --file="$CR_PREFLIGHT"
```

Expect exit 0, `CUSTOMER_REPLY_PREFLIGHT_READY`, read-only `on` at both checks and
final ROLLBACK. No application functions or customer records are read. If the exact
state is `ALREADY_APPLIED`, installation is unnecessary. Any mismatch or unexplained
event trigger/default privilege stops the release; do not repair/adopt captures.

**PRODUCTION WRITE, separate approval required**: review `cat "$CR_RUNNER"` and
its hash, then use the same fresh psql command with a new `mktemp` log and
`--file="$CR_RUNNER"`. Do not use `--single-transaction` or an existing session.
The runner obtains a version-specific transaction advisory lock and a ledger
SHARE ROW EXCLUSIVE lock, rechecks prerequisites/state, strips only the migration's
outer BEGIN/COMMIT for execution, installs it, records the receipt and rechecks all
contracts before the sole COMMIT. The receipt's `statements` is one text[] element
containing the complete normalized migration, including original BEGIN/COMMIT.
Exact repeats perform no DDL or history/data changes. Errors exit nonzero and
connection closure rolls back all DDL and the receipt. Do not retry an uncertain
COMMIT; inspect actual state using the read-only preflight first.

Require `CUSTOMER_REPLY_INSTALLED_AND_RECORDED`, COMMIT and
`CUSTOMER_REPLY_RUNNER_COMMITTED`, then independently rerun the read-only preflight
and require `ALREADY_APPLIED`. Confirm PostgREST recognizes the new read RPC using
an approved synthetic/controlled workspace before enabling application consumers;
a ledger receipt alone does not prove its schema cache is current. Inspect the
existing DDL/cache-reload mechanism; if recognition fails, stop for a separately
approved reload rather than discovering the problem through real email sending.
Release the DDL freeze only after review. Finally
stage/deploy the exact reviewed application revision and perform separately
approved hydrated/controlled-mailbox acceptance before promotion. No such
production action was performed during this local preparation.

Local rehearsal passed five test groups: complete read-only preflight and COMMIT,
independent receipt/service-role reads, exact repeat, injected failures before and
after bookkeeping, 11 conflicting/incomplete states, target/installer rejection,
and concurrent runners. The installer was non-superuser postgres; the fresh
fixture was stopped with evidence retained. This supplements the prior complete-
schema lifecycle tests; it does not replace hydrated or real-mailbox acceptance.
