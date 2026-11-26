# Collections priority and recent contact

Local implementation of Osaretin feedback 1, 3, 4 and 7, based on released
`a448286f841f5453494e540dd413b38e6da399cb`. Feedback 2 remains a product-policy
question: the canonical High/Medium/Low thresholds are unchanged.

## Default order

Currencies are grouped alphabetically before comparing any amounts. Within a
currency: existing escalation predicate first, remaining outstanding descending,
overdue days descending, then invoice ID ascending. The existing escalation rule
is 30+ overdue days AND 5,000+ outstanding in invoice currency; no conversion.
Collections and Action Center share both that predicate and the account-owner
review/contact recommendation. Escalation does not automatically send anything.
Action Center priority numbering restarts within each currency, before pagination.

Action Center keeps its existing today-action population. Collections retains its
overdue/positive-outstanding/active-client filters and risk filters. AR Focus
retains its currency-scoped overdue population and ten-row limit. Their default
order is shared; other existing selectable sorts are not changed.

Collections must load its complete filtered population, sort, then paginate:
sorting only one SQL page would produce incorrect priority order. Exact-count
reads advance by the actual response size, so a lower API cap cannot silently
truncate the population. Missing/drifting counts, repeated IDs, missing row IDs
and partial failures stop the read. Independent HTTP pages are not an atomic
database snapshot: same-count concurrent value changes cannot all be detected. Totals reuse this same full population rather than a duplicate scan. Reads remain
workspace-scoped and authenticated. This increases memory and query costs for
large portfolios; measure representative portfolio sizes before rollout. No
schema change or new SQL ordering expression is introduced.

## Recently contacted — still outstanding

Action Center includes this section even when its today-action queue is empty.
It uses persisted successful reminder-email history, not WhatsApp clicks,
failed/uncertain attempts, or a new invoice status. The latest contact is shown
once per currently collectible invoice with a remaining balance. The period is
today and the preceding 29 workspace calendar dates. Paid, archived, draft/void
and inactive-client records remain excluded. Full history remains available via
Reminders' History tab. Successful invoice-delivery logs are used only as inputs
to existing reminder eligibility; they are not counted as reminder contacts.

Recent contacts are independently paginated at 20 records per page after complete
population filtering and currency-aware ordering. Only visible records need
projection. The extra delivery-log read is restricted to those invoice IDs.

Next eligible follow-up is a read-only projection using the existing pure
`buildEligibleReminderCandidates` evaluator, with current balances, rules,
templates, contacts and history held constant. It evaluates today through 90
days ahead, stopping per invoice at the first eligible day. This preserves
one-shot stages, satisfied occurrences, due-date-anchored recurrence and contact
cooldowns; it does not mean last contact plus seven days. No address/no usable
rule/no result within the window produces an explicit no-derived-date message.
This is not a scheduled send, automation guarantee, payment forecast or a claim
that no later date can ever exist. Rule/balance/contact changes require refresh.

All additional reads are workspace-filtered. Projection read failures show an
unavailable message without manufacturing a date or disabling the existing queue.
The section is informational and introduces no send/retry action or new state.
History loading and projection have no write, claim or provider operations.

## Focused validation

Use October 25, 2026 for Northbeam examples. Brightwave (GBP 48,000, 35 days)
escalates ahead of Kite (GBP 180, 67 days), although both retain High priority.
USD amounts remain separate. Verify stable ID ties, descending amount and age,
and escalation ahead of a larger non-escalating invoice in the same currency.

`node --test scripts/tests/collection-priority-contact.test.cjs` checks ordering,
shared escalation, post-contact queue disappearance and continued visibility,
workspace-scoped reads, failed reads, paid/archived/inactive exclusions, calendar
boundaries, deduplication and actual recurrence/cooldown projection.

Existing focused Action Center, Collections and reminder eligibility tests remain
applicable; only assertions for the intentionally replaced default order change.
Offline component screenshots verify presentation and page overflow, not hydrated
authentication, database RLS or end-to-end delivery workflows. No production
data or real provider is needed. No migration, cron change or routing cutover is
part of this batch.

## Completed integration review

The genuine Next middleware, Auth, PostgREST, server action and hydrated browser
flow were exercised on the retained, identity-checked synthetic kitz9z stack.
A fake Resend transport received one reminder; the RSC refresh removed the
satisfied action and displayed its still-outstanding GBP 8,200 invoice. One
successful history record survived navigation and reload, with no redelivery.
Category From and the released verified workspace Reply-To were retained.
The first history assertion expected a link where the existing UI renders plain
text; the corrected assertion counted exactly one actual table row. This was a
test-locator correction, not evidence of duplicated history.

The Windows cross-drive Next development export failed before application
behavior. A same-drive export corrected the harness. Neither failure changed
application sending or migration logic; the successful send was not repeated.

Twenty-two focused offline checks passed, including low API caps, incomplete and
changing counts, complete currency-aware pagination, the 30-calendar-day start
boundary and inclusion of day 90 without inventing a day-91 occurrence.
Seventy-six affected existing Action Center, Collections and dashboard loader
checks passed. Earlier unrelated checks were reused. The candidate clean export
passed the production build and its TypeScript stage; focused lint passed.

### Volume measurements

All timings below use a synthetic 2,500-invoice workspace, local production-mode
Next, real local Supabase, and disabled browser prefetch for isolated samples.
Three samples per route are diagnostic, not a production SLA. The earlier
baseline was re-timed after the calendar date changed, reusing its exact
manifest-matched build; no fixture history was rewritten to force a comparison.

| Route | Baseline median | Candidate median | Baseline/candidate HTTP data reads |
| --- | --- | --- | --- |
| Action Center | 8.546 s | 7.073 s | 43 / 43 |
| Collections | 3.472 s | 3.186 s | 25 / 23 |

Observed worker heap peaks were 126 MB baseline and 106 MB candidate; RSS peaks
were approximately 1,531 MB and 802 MB. Short samples cannot establish long-term
memory behavior. No material regression was demonstrated in this fixture.

PostgREST returned 2,000 rows with an exact total of 2,500 for a diagnostic
Range request. Application reads use 500-row requests. A separate 128-row-cap
regression retrieved all 2,049 records in 17 requests; missing/drifting counts
and partial failures stopped without publishing a truncated population.

The old unbounded projection took roughly five seconds for 1,000 recent contacts.
Projection is now limited to the visible 20-record page after full filtering and
ordering. In-memory measurements were about 0.27 s at 1,000 contacts, 0.30 s at
10,000 and 1.57 s at 50,000; the latter added about 22 MB of JS heap and returned
roughly 4 KB of page data. These larger figures are projection-only, not full
database-route benchmarks. Full population loading remains O(N).

### Evidence and remaining release decisions

Evidence is intentionally untracked under tmp:

- collection-hydrated-b8FejS: successful send/refresh checks, followed by the
  incorrect history-link locator; one fake delivery and no real message.
- collection-hydrated-on2HvJ: completed history/navigation, 2,500-row pagination,
  exact API range counts, no duplicated history and stopped owned resources.
- collection-hydrated-jtGpWB: candidate production build, benchmark, actual 320px
  paginator, unchanged history and no sends.
- collection-hydrated-F2wSof: same-day baseline runtime comparison using the
  manifest-matched previously built released source.
- collection-followup-visual: 18 offline before/after width/theme/state checks.

The new paginator fits 320px. The unrelated populated Action Center cash-summary
overflow remains 347px at a 320px viewport before and after; it was not broadened
into this change. Table scrolling remains intentional. Offline screenshots do
not substitute for the separately completed genuine hydrated tests.

No implementation-specific blocker was found within this tested scope. Before
release, review the uncommitted diff, agree the supported portfolio volume and
response-time budget, and use controlled deployment acceptance. Actual database
routes were measured at 2,500 invoices; larger production-scale responsiveness
is not established by the 50,000-contact in-memory projection. Do not claim the
entire application verified. Keep feedback 2 and Nigeria/NGN work separate.
No migration, production connection, real email or cron invocation is required
by this batch. All test-started services were stopped; other environments and
all volumes were retained. Preserve delivery claims, financial calculations,
eligibility and released Reply-To routing during rollout.


## Protected Preview acceptance plan

This is preparation only. Use the exact commit returned by the local checkpoint;
do not push, link, deploy, change remote configuration or create aliases as part
of the checkpoint. O(N) loading and these measurements establish no
supported-volume guarantee. Feedback 2 and the pre-existing 320px cash-summary
overflow remain open.

1. Obtain separate approval for cloud execution. Read back the existing Arrexia
   project/scope, Preview backend targets, protection availability, live domain
   assignments and cron definitions without displaying secrets. Recheck live
   state then; saved deployment IDs do not establish the current live state.
2. Prefer an already provisioned isolated Supabase project containing synthetic
   workspaces, current schema/RLS and required RPCs. It must be distinct from
   production and hosted customer/QA data. If unavailable, stop provisioning for
   separate approval; never copy production credentials or customer records.
   No migration is added by this feature.
3. For cloud post-send acceptance, explicitly configure only that synthetic
   workspace to use existing custom SMTP with a TLS-capable capture sink that
   cannot relay real mail. The current code has no general deployed fake-delivery
   switch: the local fetch interception harness is not a Preview capability.
   RESEND_TEST_RECIPIENT_EMAIL is a recipient restriction, not fake delivery.
   Without an isolated sink, restrict Preview acceptance to reads and reuse the
   genuine local fake-provider post-send evidence. Do not send through a
   production-backed Preview.
4. Prepare a clean committed-source export and manifest of the exact checkpoint.
   Exclude tmp, environment files, credentials, dependencies, .next and private
   captures. Use the existing arrexia project under reachotoom-debugs-projects
   and the established pinned npx --yes vercel@64.3.1 workflow. A normal deploy
   without --prod creates the intended Preview candidate; do not promote it.
5. Scope NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY and
   SUPABASE_SERVICE_ROLE_KEY to the isolated project. Set NEXT_PUBLIC_APP_URL at
   build and runtime to a newly reviewed acceptance hostname. Confirm provider
   selection cannot fall back to live Resend and that existing workspace SMTP
   sender behavior is preserved. Do not change canonical production origin.
6. Verify Ready status, project, exact source commit, backend identity, protection
   and a new alias's availability/assignment. Preserve global protection, older
   acceptance aliases/exceptions and production domains. Use authorized logged-in
   testers; this batch needs no public protection exception or bypass in links.
   Verify no active Preview cron schedule or duplicate execution was introduced;
   stop on uncertainty without changing existing production schedules.
7. In synthetic workspaces, check GBP/USD separation, default order and stable
   ties across pages/risk filters, persistent recent contact, 30-calendar-day
   boundaries, derived-not-scheduled copy, history navigation and 320/390px views.
   Record actual loaded workspace/recipient/provider identities before any
   separately authorized fake-sink send. Verify one attempt/history row, unchanged
   remaining balance and correct headers; never claim real mailbox delivery.

External effects requiring approval: project linking/metadata requests and local
link files; Preview upload/build/logging and cost; alias assignment; isolated Auth
sessions and fixture changes; capture-sink traffic; and any cleanup of remote
artifacts. Do not run migrations, jobs, push, promote or change cron/protection as
an implicit part of acceptance. No such external effect occurred in this step.
