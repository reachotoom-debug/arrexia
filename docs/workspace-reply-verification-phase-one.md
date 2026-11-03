# Workspace reply verification — phase 1

Base: `62fcd63035471fc6ff3e694314416ea5e16d29c0`.

This phase only verifies and stores a destination. **Customer invoices and manual/automated reminders retain existing routing.** Arrexia subscription, billing, support and operational identities are unchanged. No business contact or SMTP From address is trusted automatically. Verification proves mailbox access at confirmation time, not permanent ownership or business authority.

## State and permissions

The additive migration is `20261103090000_workspace_reply_verification.sql`. Its three new RLS-enabled tables have no direct API access, including service-role table access. A single service-only SECURITY DEFINER RPC exposes controlled lifecycle operations; public/anon/authenticated cannot execute it. Server actions derive the actor from the authenticated workspace membership, never from a submitted actor ID. The database independently checks owner/admin membership, held with a row lock through the operation. Service-role keys remain server-only. Operators/DB owners remain trusted administrators.

Only owners/admins view private status, request, resend or cancel. The recipient may confirm mailbox possession without an Arrexia account. The public POST accepts only workspace ID and token; it cannot edit the address, requester or any other field. The database requires that workspace's current pending request, matching digest, pending state and unexpired timestamp, and copies only the immutable stored address. Direct RPC access remains service-only. The token is 256 random bits; only its SHA-256 digest is stored. Address domain is lowercased; local part is preserved. One pending request per workspace, locked lifecycle operations and current-request matching prevent stale/replayed confirmations. Old verified addresses survive request, resend, cancellation and provider failure. Verification changes no customer email headers in this phase.

Every request/resend counts toward durable limits, including failed or uncertain delivery: 60-second workspace cooldown, five requests/workspace/hour, ten/requester/hour across workspaces. Resend rotates and supersedes the old token. Cancelling does not reset limits. Transaction-scoped advisory locks serialize workspace and requester counters; hash collisions can over-serialize but cannot bypass limits. No cleanup job is introduced. Any later retention policy must preserve the rolling limit window and required audit history.

Activation, token consumption and the dedicated private `workspace_reply_audit` event commit together. Audit records contain IDs, actor and event, not mailbox addresses, bearer tokens or URLs. Activation has a NULL actor because the proof establishes mailbox possession, not account identity; the request retains its authenticated administrator and workspace association. Existing best-effort activity logging is not used for this security transition. A late delivery response cannot mutate a superseded request. A crash after reservation leaves delivery pending; a thrown provider result is uncertain, not proof of non-delivery. The administrator can retry subject to limits; only the newest token works.

## Confirmation and privacy

Verification messages use the existing central authorized From and support Reply-To through Resend; workspace SMTP credentials are not used to prove the destination. A token URL exists only in the verification email and ephemeral memory, not logs or action results. The fragment is not sent in the GET request. The standalone HTML route bypasses app analytics/layout scripts, removes the fragment immediately, has a nonce-only CSP, no third-party resources, `no-store` and `no-referrer`. GET does not consume/activate; the explicit button POST carries proof in a bounded JSON body, omits account cookies and requires no login. Errors are generic and never include provider/SQL payloads.

Before any controlled deployment, confirm provider click/open tracking and reverse-proxy/APM/request-body logging cannot capture bearer links or POST bodies. Fragment preservation through mail clients/security scanners needs a controlled mailbox check. Do not enable tracking for these messages. No actual mailbox delivery has been tested locally.

## Checks and limitations

`node --test scripts/tests/workspace-reply.test.cjs` uses fake delivery, offline React rendering and a sandboxed page script. `scripts/tests/workspace-reply-db.test.cjs` creates and stops a fresh loopback-only native PostgreSQL cluster with an allowlisted environment and verifies its directory, port and address before applying SQL. Set `ARREXIA_TEST_PG_BIN` to an already installed PostgreSQL binary directory. It reads no application environment files. Every SQL invocation is a new connection; successful calls commit and are inspected independently. Tests cover role/API denial, token lifecycle, old-address retention, workspace/requester limits, races and injected audit failure.

The minimal database fixture is supplemented by the full reviewed application-schema mode: set `ARREXIA_REPLY_SCHEMA_INPUT` to the existing schema-only snapshot (SHA-256 `b3816d4071422bfa12d745f209e487ee3468fd283298fc5561572c6ccc90540b`). `workspace-reply-full-schema.cjs` loads all saved application tables, functions, triggers, grants and RLS, the explicit reviewed invoice prerequisites and eight October corrections, exact production-aligned dependency definitions, and guarded F14 correction before the new migration. It verifies the 12 dependency fingerprints and importer definition remain unchanged. This creates 37 public tables including the three new ones. No unreviewed historical migration chain or customer data is replayed.

This reconstructs the reviewed public application schema, not a complete hosted Supabase platform: Auth users is the saved ID-only stub, PostgREST/Auth services are not running, and native fixture postgres is a superuser whereas the captured hosted postgres owner is not. Current production state is not established by this rehearsal. Hosted role/default-grant compatibility and middleware/proxy behavior still require controlled deployment rehearsal.

`node scripts/tests/workspace-reply-browser.cjs <schema-only.sql> <installed-chrome.exe>` hydrates the actual React Settings component, invokes actual server actions/service/confirmation handlers over a synthetic Next transport, and uses the full-schema disposable database with service-role RPC calls. Authentication and mail are fake; all page requests are limited to the new loopback fixture. Screenshots capture the viewport at 320, 390 and 1280 pixels under light/dark OS preferences and measure document width. Public confirmation is tested with no cookies, including same-tab fragment reopening, expiry, supersession and repeated confirmation. The tool tests real React hydration, but does not establish the full Next.js server-action protocol, caching or hosted authentication integration. Verification tokens remain in ephemeral fake-mail memory and are not written into result files or screenshots.

Typecheck uses `--noEmit --incremental false`. No real mailbox delivery or provider tracking behavior has been tested; those remain rollout prerequisites.

## Actual Next.js / local Supabase integration status

**Local integration passed (November 4, 2026, Asia/Amman).** The earlier missing-Docker-daemon prerequisite was resolved by the operator. `workspace-reply-supabase-integration.cjs` creates a new, uniquely labelled Docker stack using cached Supabase PostgreSQL 17.11, GoTrue v2.197.0, PostgREST v16.4, Kong 2.8.1 and Mailpit v1.31.3 images; no images are pulled. It runs the actual Next.js app with webpack development compilation and real middleware, login cookies, Auth requests, RLS, PostgREST and Next server actions. The prior default Turbopack production compilation is a separate check.

Latest corrected-card evidence: `D:\arrexia\reply-supabase-integration-kITz9z\result.json`, with 66 integration assertions and 12 viewport screenshots. The genuine Auth users table has 35 columns, and application functions/migrations run as non-superuser postgres. The source snapshot's ID-only Auth stub and role declarations are explicitly omitted; managed Auth helper installation and fresh-role passwords use the fixture's administrative role. All 12 approved dependency fingerprints match before F14 installation, the original guarded migration passes, and the reply migration leaves the importer unchanged. No hashes, guards or historical migrations are edited.

An internal Docker network contains DB/Auth/PostgREST/Mailpit. Only the gateway also joins a new ingress network with IP masquerading disabled, because Docker Desktop did not forward an internal-only network's published port to Windows. The gateway is published on `127.0.0.1:55626`; Next and the fake provider bind `127.0.0.1:55627` and `127.0.0.1:55628`. The database has no host-published port. Each network, container and volume belongs only to this test; labels, IDs, mount identity and bindings are verified. The minimal Kong configuration routes genuine Auth/PostgREST endpoints; it does not reproduce all hosted gateway plugins or unrelated Storage/Realtime/Edge services.

**Do not run the repository's current `supabase start` or reset workflow against its `flowcollect` project.** The harness uses a new volume and explicit reviewed schema preparation, with no automatic historical replay, seeds, existing database reuse or migration-history repair. Database background workers/preloads are disabled. Existing `supabase_*_arrexia-local-test` and `supabase_db_flowcollect` containers are inventoried read-only and their IDs, start timestamps, restart counts and running states are compared afterward.

Covered through the actual app/services:

- Owner request and administrator request/resend/cancel, ordinary-member UI denial and forged Next-action denial, plus forged cross-workspace action denial.
- Real anonymous/authenticated JWTs cannot read private state/hashes, mutate the destination or invoke the privileged RPC through PostgREST. Direct SQL tests establish the tested role first, then verify the same denials.
- Logged-out public GET never activates. A valid token cannot submit an address edit or target another workspace; rejection leaves the original destination intact, and the unchanged proof still confirms its stored address.
- Expired, superseded and reused proofs fail; replacement and cancellation preserve the previous verified address. Double-clicks and later replay are exercised.
- Actual Settings and standalone confirmation pages fit 320/390/1280-pixel viewports under light/dark OS preferences. Visual review found low contrast in the new Settings card over the existing light shell; adding `bg-background` fixes only this card. All six Settings text/background measurements meet 4.5:1 contrast.
- Actual Resend SDK calls are intercepted only at outbound HTTP transport and captured by the fixture provider. Auth, middleware, database calls and server actions are not mocked. Verification tokens are absent from the actual Next log and are never saved in fake outbox evidence. External real-mail delivery and tracking remain untested.

The earlier native-database tests remain the evidence for injected audit failure, request concurrency and durable rate limits; they are not relabelled as app integration tests. This local integration does not establish current production schema, deployed runtime behavior, provider tracking, mailbox delivery or every hosted Supabase feature. The harness stops only resources it created and retains volumes, stopped containers, protected fixture configuration and sanitized logs. No existing customer environment is queried or modified.

`node scripts/tests/workspace-reply-next-build.cjs --copy-source` performs production compilation separately. It exports the current source into a fresh artifact directory and copies already installed dependencies without running an install. The environment excludes inherited application credentials and refuses application `.env` files; HTTP/DNS guards permit only a fresh loopback 503 endpoint. This deliberately supplies **no backend** and must never be reported as Supabase integration. A direct worktree build fails because Turbopack rejects the existing `node_modules` junction outside its configured root; the copied-source build tests the default compiler without changing application configuration. Generated source copies, dependencies and build output stay outside Git.

The earlier default Turbopack build/postbuild passed in `D:\arrexia\reply-next-build-CHpGSl`; the corrected-card build also passed with exit codes 0/0 and unchanged tsconfig in `D:\arrexia\reply-next-build-4ipHHx`. All 1,072 compared application/configuration/migration source files match the worktree. Build artifacts contain `result.json`, `build.log` and `source-manifest.json`. Compilation alone remains labelled `integrationValidated: false`; the separate genuine-service integration result is authoritative for the tested workflows. All eight focused fake-provider/API/UI tests, focused application ESLint and diff checks passed after the correction. The final integration result confirms all five test containers stopped and protected-environment metadata unchanged; its three host listener ports are closed. Networks, volumes and evidence are retained.

## Controlled rollout prerequisites and rollback

### Dedicated phase-one runner and read-only preflight

Application checkpoint: `92510678568b983235659787d46983f8892cc784`. Release tooling is additive; invoice/reminder routing, subscription billing, the application migration and all F14 files remain unchanged. Completed application integration/build evidence above is reused.

`scripts/db/build-workspace-reply-runner.cjs` generates a runner or a separate read-only preflight into existing `tmp/`, refusing overwrites. It pins the LF-normalized migration SHA-256 (`80bf302e06093ace64a0810d98f780f25608c64ab48a8a7aff0ca834f04d8378`) and a source-derived approval manifest for the new namespace. The manifest contains only schema/security definitions produced by that unchanged migration in a fresh fixture; no production captures, addresses, tokens or records are included. Do not regenerate it or relax a guard to accept a production mismatch.

The runner verifies/removes only the migration's exact outer `BEGIN` and `COMMIT`. The enclosed DDL executes inside one new transaction, followed by one receipt:

- `version = 20261103090000`
- `name = workspace_reply_verification`
- `statements = ARRAY[complete LF-normalized original migration]::text[]`, including its original comments and transaction envelope.

This preserves the repository's manual-release bookkeeping convention (`f14-apply-gated.template.psql:90` and `build-f14-gated-runner.cjs:43`) without invoking its specialized runner or gates. The phase-one runner never creates/repairs the ledger, replays older migrations, changes ownership automatically, grants extra privileges or repairs records.

Supported preconditions are PostgreSQL 17, effective installer `postgres`, UUID workspace primary key, expected non-null membership column types, installer-owned ordinary prerequisite tables with enabled/unforced RLS, and existing API roles with intended isolation. The ledger must be an ordinary table with exactly `version text`, `name text`, `statements text[]`, a valid non-deferrable version primary key, disabled RLS and no enabled user triggers. The installer needs ledger SELECT/INSERT and table-lock capability. Unexpected state stops without grants or repair.

Two states are accepted: `READY` (no new namespace objects or receipt), or `ALREADY_APPLIED` (exact receipt and exact approved schema/security). Partial objects, another version/name, wrong statement text, extra overloads, ownership/ACL drift or an incomplete receipt stop. Already-applied execution performs no DDL/data/history changes. Synthetic witness verified addresses, pending requests and audit history are checked unchanged in rehearsal.

Execution uses a transaction-scoped advisory lock and a ledger SHARE ROW EXCLUSIVE lock, 10-second lock timeout and 120-second statement timeout. Concurrent copies serialize; only one records a receipt. Freeze relevant DDL/ACL/role changes and manual ledger edits during the short operation. Inspect reported database event triggers/default privileges; unfamiliar side effects need review. No payment-import gate, cron pause or session termination is part of this procedure.

Runner rehearsal passed: one builder test and six database test groups, covering 21 scenarios, in `tmp/reply-runner-QySDZx/result.json`. The fresh loopback PostgreSQL 17 cluster used a non-superuser postgres installer, matching ownership relevant to this migration, and the supported ledger schema. It was stopped and retained. Independent connections confirmed the exact committed receipt, data-preserving repeat, serialized concurrent execution and unchanged prior history. Fixture-only event triggers injected failures before receipt and AFTER receipt insertion while the generated runner stayed unchanged; both schema and receipt rolled back. Partial objects, receipt/name/body conflicts, missing receipt, ACL/security/owner/overload drift, audit rewrite rules, custom collation, unsupported ledger state, wrong installer, missing/wrong target and elevated API-role capability all rejected without repair. Successful preflights stayed read-only and completed ROLLBACK. This is runner-only evidence; the earlier 66 actual-app assertions/build remain reused, and no Docker/customer environment was accessed for this rehearsal.

Every operation requires independently approved database name, server-side address and server-side port. The typed `inet` comparison rejects NULL/different addresses and accepts equivalent IPv6 spellings. A connection host/pooler port is not necessarily `inet_server_addr()`/`inet_server_port()`. Obtain the engine identity from the approved existing target capture; do not guess it or copy local fixture values. Target mismatch/missing variables raise SQL errors with nonzero client exit. The preflight uses a repeatable-read READ ONLY transaction, reads catalogs and the relevant ledger receipt only, invokes no application function and ends in ROLLBACK.

### Next operator commands — review and preflight first

Use the exact final release revision from the checkpoint report. These commands are documented, not executed against production by Codex. Keep all generated files/evidence out of Git. The existing `tmp/` directory is used; no release directory or worktree is created.

```bash
# LOCAL ONLY: require the reviewed revision and no tracked modifications.
cd /d/arrexia/workspace-reply-verification
git rev-parse HEAD
git diff --exit-code
git diff --cached --exit-code
REPLY_TAG="$(date -u +%Y%m%dT%H%M%SZ)-$$"
REPLY_PREFLIGHT="tmp/reply-preflight-${REPLY_TAG}.readonly.psql"
REPLY_RUNNER="tmp/reply-apply-${REPLY_TAG}.psql"
node scripts/db/build-workspace-reply-runner.cjs --preflight "$REPLY_PREFLIGHT"
node scripts/db/build-workspace-reply-runner.cjs --runner "$REPLY_RUNNER"
sha256sum "$REPLY_PREFLIGHT" "$REPLY_RUNNER"
cat "$REPLY_PREFLIGHT"
```

Stop on any builder error/hash mismatch or unexplained tracked change. Review the whole preflight before connecting. Do not use `supabase db push`, the F14 runner, `--single-transaction` or an existing interactive transaction. These files require a fresh password-prompt PostgreSQL 18 `psql -X` process; do not embed passwords or introduce a service-profile requirement.

```bash
# PRODUCTION READ-ONLY, only after target/access approval. No password in variables.
read -r -p 'Approved connection host: ' REPLY_HOST
read -r -p 'Approved connection port: ' REPLY_PORT
read -r -p 'Approved installer login: ' REPLY_USER
read -r -p 'Approved database: ' REPLY_DB
read -r -p 'Approved server-side inet address: ' REPLY_SERVER_ADDR
read -r -p 'Approved server-side port: ' REPLY_SERVER_PORT
REPLY_PSQL='/c/Program Files/PostgreSQL/18/bin/psql.exe'
REPLY_PREFLIGHT_LOG="$(mktemp "tmp/reply-preflight-${REPLY_TAG}.XXXXXX.log")"
"$REPLY_PSQL" -X -W -h "$REPLY_HOST" -p "$REPLY_PORT" -U "$REPLY_USER" \
  --dbname="dbname=$REPLY_DB sslmode=require" --set=ON_ERROR_STOP=1 \
  --set="reply_expected_database=$REPLY_DB" \
  --set="reply_expected_server_addr=$REPLY_SERVER_ADDR" \
  --set="reply_expected_server_port=$REPLY_SERVER_PORT" \
  --output="$REPLY_PREFLIGHT_LOG" --file="$REPLY_PREFLIGHT"
```

The password prompt and diagnostic notices stay in the terminal; query/transaction results fill a newly created empty log, never prior evidence. Require client exit 0, both read-only checks `on`, final ROLLBACK and `READY`/`ALREADY_APPLIED`. Any failure or mismatch stops. `ALREADY_APPLIED` needs no migration run. A passing preflight is a snapshot, not approval to migrate/deploy.

After preflight review and separate explicit write approval, inspect `cat "$REPLY_RUNNER"`, verify its recorded hash and run the same psql command with `--file="$REPLY_RUNNER"` and a fresh `mktemp` output log. This is **PRODUCTION WRITE**. Require exit 0, `COMMIT` and `REPLY_RUNNER_COMMITTED`, then rerun the entire read-only preflight in a fresh connection/log and require `ALREADY_APPLIED`. Any failure stops rollout. On an uncertain commit acknowledgment, inspect read-only first; never repair/adopt a partial state or retry automatically. No script deploys or enables new routing.

### Candidate, mailbox acceptance and unresolved decisions

Keep existing authorized From/provider behavior and configuration names: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, server-only `SUPABASE_SERVICE_ROLE_KEY`/`RESEND_API_KEY`, `NEXT_PUBLIC_APP_URL`, and `ARREXIA_EMAIL_FROM` (or `EMAIL_FROM`). Review existing optional support identity overrides (`ARREXIA_EMAIL_REPLY_TO_SUPPORT`, `ARREXIA_EMAIL_TO_SUPPORT`). No new rollout flag is implemented. Do not change existing billing/collections routing variables.

Use the existing project's protected candidate workflow and record release SHA, deployment ID/URL and source hash. `NEXT_PUBLIC_APP_URL` takes precedence over generated Vercel URLs. With a staged production candidate (`--prod --skip-domain`), `VERCEL_ENV=production` does not select the preview `VERCEL_URL` fallback. Keeping the canonical production origin is correct after promotion, but emailed links cannot prove the unpromoted candidate while that hostname still serves the previous revision.

Required operator decisions before deployment:

1. Choose either an approved isolated preview/candidate environment with a trusted link origin, or private candidate route checks followed by controlled canonical-link acceptance after promotion. Manually moving a fragment to the candidate tests only route behavior; it is not end-to-end verification-link delivery acceptance. Do not change a production-global origin merely to test a candidate.
2. Confirm how staff access candidate deployment protection while being logged out of Arrexia. A Vercel staff session and an Arrexia session are different. Preserve protection; never put bypass secrets into verification emails or URLs. Confirm the canonical production confirmation route is accessible to intended recipients without an Arrexia account; any protection-policy change needs separate approval.
3. There is no per-workspace feature flag. Promotion exposes verification management to all eligible owners/admins. Decide whether that exposure is acceptable before the controlled mailbox check, or arrange a separately approved restricted environment first.

Mailbox acceptance must verify a real controlled recipient receives the expected trusted-origin link without tracking rewrites that expose its token; inspect provider click/open tracking and proxy/APM request-body logging controls first. Use a logged-out Arrexia browser: GET changes nothing, explicit POST verifies the already-selected mailbox, repeated/expired/superseded links fail, and owner/admin Settings reflects the result. Check replacement retains the previous verified mailbox until confirmation, cancellation, member denial and private audit events. Do not record bearer URLs/tokens in acceptance logs. Customer invoice/reminder replies still use the existing routing throughout phase one.

Record the actual prior deployed revision before rollout. Application rollback restores that revision while preserving all three verification tables, requests, audit records and the migration receipt. If verification must be suspended, separately authorize blocking its endpoints/RPC and account for in-flight requests; do not invent a configuration switch. Never DROP/CASCADE, delete verification history or rewrite ledger receipts as rollback. Retained schema/data supports later recovery under explicit approval.

The existing enforceable app-path control is the new RPC's service_role EXECUTE grant; revoking it is a separately approved production permission change, not an action performed by this tooling. Coordinate any already-admitted requests and trusted administrative callers. Such a deliberate suspension changes the approved ACL, so a later preflight must reject it as drift; do not rerun the installer to restore access. Reopening needs an explicit reviewed permission action and verification, with the same stored data/history retained.

1. Review the additive migration, service-only ACL, SECURITY DEFINER owner and schema compatibility in an isolated deployment rehearsal. Do not replay historical migrations.
2. Confirm rate/expiry defaults. Prepare the public trusted HTTPS origin, non-tracked verification delivery and privacy controls. Existing workspaces start with no verified address; there is no backfill.
3. Apply the additive migration through the approved migration-history workflow **before** deploying the phase-one UI. This document does not authorize production execution.
4. Deploy only the reviewed revision; perform a controlled mailbox verification using authorized test accounts. Validate member denial, replacement and token replay. Audit visibility/export remains an administrative operation in this phase.
5. Leave invoice/reminder sending unchanged. Customer-routing cutover, no-destination sending gate, pending-reminder/backlog policy and actual shared alias transition are a separate approved phase.

Rollback the phase-one application to the previous revision; existing customer sending is unaffected because no sending resolver changed. Preserve all new tables, verified state and audit history. If verification itself must be suspended, reject its API/server actions and revoke EXECUTE on the new RPC from service_role through a separately reviewed operational change; outstanding links then fail closed. Do not restore plaintext tokens, trust contact addresses or drop tables as an automatic rollback. Account for in-flight verification transactions before changing permissions. Re-enabling later requires explicit review. Never modify the historical F14 or October migrations.
