# Overdue aging presentation

Base: released main `26fba6981500fd04c0d97011863c01d892ac0127`.

Approved design: replace operational invoice High/Medium/Low labels with
1–14 days overdue, 15–59 days overdue and 60+ days overdue. Derive the label
from canonical workspace overdue days and collectible status, independently
of amount. Due-today, future, paid, void, draft and archived invoices have no
overdue band. Preserve internal priority fields for existing logic.

Implementation covers current routed Invoices, Collections, Action Center,
dashboard Overview and AR Focus. Collections and Invoice smart filters use
the same day boundaries before counting/sorting/pagination. Legacy URL keys
`risk=high|medium|low` and `smart-*-risk` remain, now selecting aging bands.
Filtered views explicitly explain the change from previous amount-based priority
links. Archived invoice views clear legacy smart filters and explain that aging
bands do not apply, rather than showing a misleading selected aging label.
Existing custom sorts and released currency/escalation/amount/age/ID ordering
are unchanged. Archived Invoice list rows now retain their archive timestamp.

Dashboard aging distributions count/sum the same source population into the
new bands; currency scopes and sum formulas are unchanged. Existing canonical
age/amount exposure totals and Action Center customer counts retain their
original calculations and now explicitly describe that heuristic rather than
pretending to be aging bands or credit-risk tiers. No change to reminder
eligibility, action inclusion, escalation, delivery, Reply-To or SQL definitions.
General AR aging reports and public aging-calculator tools are separate;
this does not complete feedback #12.

Focused offline tests cover the Oct 25, 2026 Northbeam small-old and large-young
examples, band edges, status exclusions, accessible labels, actual Collections
filter/pagination/workspace scope and actual Dashboard currency-scoped aging
summaries versus retained financial exposure. Type/lint checks use existing
local dependencies. No build, database, application server or external service
is required. Existing tmp evidence is preserved.

Remaining historical High/Medium/Low UI sources are in unrouted legacy dashboard
components: RiskRow, CollectionsModeView/Tab, StandardActionRow, ArDashboardTab,
CollectionsDashboardTab and components/dashboard/ArFocusTab/CollectionsModeTab.
The current dashboard page imports Overview KPI/Insight, ArFocusView and
OwnerOverviewView directly; its old Collections mode URL redirects to Overview.
These legacy components must adopt the aging adapter before being re-enabled;
their legacy risk fields must not simply be relabelled as aging. Public
InvoiceAgingCalculator interpretation and static marketing screenshots are
outside operational aging-label scope. Existing 320px overflow, O(N) loading
and absence of a supported-volume guarantee remain open.

Final local review: legacy filters now show an explicit compatibility notice,
archived smart-filter links cannot imply an active overdue band, and mobile
Invoice aging labels sit below the truncated title. Existing synthetic invoice
fixtures include canonical overdue days; dashboard fixtures reflect the new
aging distribution while retaining their original exposure totals.

The original 21 focused checks were reused. Two additional regressions cover
archived legacy links and placement of mobile aging labels; affected checks,
TypeScript and focused lint were run after corrections. Offline rendered
Invoices, Collections, Action Center and AR Focus were inspected at 320px and
1440px with network requests aborted. New labels fit after the card correction;
the existing Action Center 347px document width at a 320px viewport remains.
These component snapshots do not verify hydrated workflows or production data.
