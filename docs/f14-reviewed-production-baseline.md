# Reviewed F14 production-aligned baseline

Local release preparation only. No production change is authorized here.
This baseline uses the saved October 29 catalog and November 2 follow-up,
not a new connection or a claim about current live state. The follow-up showed
eight exact October version/name receipts and no F14 version/name receipt.
Receipt metadata does not independently prove stored statement content.

The manifest approves one exact reviewed importer body hash. Its difference
from repository d04a697 is whitespace on 25 blank lines and at four line ends;
quoted values, comments, tokens and newline boundaries were reconciled.
Only the existing CRLF/LF and outer ASCII whitespace normalization is permitted.
No arbitrary captured hash or general SQL whitespace normalization is accepted.
The corrected replacement body and application preview remain unchanged.

Nine dependency fingerprints differ from the former synthetic assembly:

- clients, invoice_items, invoices, payments and settings: only the identified
  trigger-function definitions have CRLF rather than LF. The JSON-based hash
  includes escaped line endings. October policy/write corrections match.
- workspace_business_date: the reviewed body has CRLF, with unchanged literals.
- auth.uid and auth.role: definitions match, with managed owner
  supabase_auth_admin rather than the synthetic postgres owner. Preserve managed
  ACLs; those ACLs are reported separately and are not part of helper hashes.
- invoices_view: preserve security_invoker=true. The earlier synthetic fixture
  omitted this documented security hardening. Never weaken production to match
  that fixture. Invoice physical ordinal gaps do not change relative order and
  are not fingerprint contributors.

The manifest retains the three already-matching dependencies. Its hashes and
the forward guard are identical; the runner builder reads that same manifest.
Unexpected definitions, owners, ACLs, role protections or dependencies must
still stop the operation. Any later drift requires review, never a new allowlist
entry during a maintenance window.

## Mandatory administrative freeze

Before installing suspension, the designated operator must obtain and record
agreement from every administrator and relevant automation owner: **no manual
legacy imports, no direct payment writes, and no relevant function/schema/role/
grant/trigger/policy/view/migration-ledger DDL or changes during the window**,
except the specifically reviewed maintenance procedure. Include owner, superuser
and owner-assuming CLI sessions. Prevent concurrent release or maintenance work.
Keep this freeze through drain, migration/bookkeeping, private acceptance and
the explicit reopen or gated rollback decision. An unaccounted privileged
writer or inability to enforce the freeze is a stop condition.

The saved follow-up found four owner-only legacy import/preview overloads and
no additional discovered caller. Their captured bodies match the earlier local
schema-only evidence. Legacy execute functions write tables without calling the
canonical importer, so its rejecting gate does not block administrative legacy
execution or direct table writes. API execution was denied to anon,
authenticated, service_role and authenticator. Owner/superuser and SET ROLE
capability remain and are part of this freeze, not evidence of API access.
Static textual/dependency discovery cannot prove no external, dynamic or
indirect caller exists. Operator confirmation of callers remains mandatory.

The committed gate must precede the server-clock drain cutoff. Observe all
pre-cutoff transactions and prepared transactions per the suspension runbook;
do not automatically terminate any. The proposed ten-minute deadline requires
operator approval. Timeout or uncertain monitoring means stop while gated.
Migration, bookkeeping, gate restoration and commit remain one transaction.
Failure, deployment failure and rollback must retain suspension; never publish
the vulnerable baseline as a rollback endpoint.

## Disposable reconstruction limits

The test-only helper reconstructs the exact reviewed body whitespace, CRLF,
managed auth ownership/ACL and invoker view in newly initialized loopback
clusters after the explicitly reviewed prerequisites and eight October files.
It verifies cluster identity and all twelve exact dependency hashes before
testing. Function bodies are byte-preserved across Windows psql input using
escaped literals; this is test transport, not a production normalization rule.

This is relevant-schema and role-behavior fidelity, not a full hosted Supabase,
PostgREST or deployment replica. Native fixture postgres remains a superuser;
the real captured owner was not. Provider-specific roles/extensions, unrelated
schema, actual external callers and physical dropped-column slots are not
replicated. Execution tests use service_role. No customer data is loaded.
Revalidate target identity/freshness and obtain separate operational approval
before any live action. Preserve the existing capture custody and rollback plan.
