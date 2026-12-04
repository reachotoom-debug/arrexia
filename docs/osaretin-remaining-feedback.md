# Osaretin feedback checklist

Reviewed against Osaretin's original `Arrexia_Test_Feedback.docx` dated 25 October 2026, Git history, and retained release evidence. The Dashboard Performance presentation is released and reconciled at `20290eba68354559dd2c74e46e207bdd738250bb` on `dpl_5opDBE4SAK1oWDg37LdcGd4guJU3`.

## Released

| Feedback | Released behavior |
| --- | --- |
| #1, #3, #4, #7 Collections workflow | Shared priorities across Collections, Action Center and AR Focus with currency separation. Action Center shows escalation and the recommended next action. Recent contact dates and next eligible reminder dates remain visible when invoices leave today's queue. |
| #5, #6 Reminders and risk cues | Action Center explains that eligible reminders need manual sending when automation is off. Risk badges have focusable explanations. |
| #8, #9, #11 Payment timing and forecast | Client history shows observed days to pay and timing relative to due dates. Invoices distinguish contractual dates, customer commitments and estimates. Performance groups observed payment speed by full-payment month and client and displays weekly projected receipts by currency. Finance DSO is tracked separately below. |
| #10, #12, #13 Receivables reporting | Overview shows due-to-date and lifetime collection rates. AR Focus shows invoice counts and amounts in the 1–30, 31–60 and 61+ overdue bands, plus each top client's overdue amount and share of the currency total. |
| #14, #15 Performance charts | Separate status views show counts or full invoice values before payments, with the currency labeled. The payments series uses straight segments with exact month and year in tooltips. Responsive ticks leave room between labels. |
| #16 Reply routing | Customer replies use the verified workspace Reply-To path. |
| #17, #18 Collections context | AI Assist shows factual internal 90-day payment history and supports owner/admin-confirmed fixed customer-facing topics. Private notes and topic selection stay out of the model payload. Private notes and collection holds are available internally. A hold blocks collection drafting and WhatsApp preparation and pauses reminders. |
| #19, #20 Draft and reminder wording | Four AI tones, clearer Final Notice wording, and optional owner/admin-approved requested dates and manual follow-up per draft. Reminder templates use a contact greeting and configured payment instructions where available. Neutral automatic fallbacks are retained. |
| #21, #22 Payments display | The Payments total wraps to show each currency in full. The effective-record KPI is labeled and the payment date is separate from record creation time. The separate 320px Action Center cash-summary overflow is also fixed. |
| #23, #24 Client display | International dial prefixes are restored in the display without changing stored destinations. Total outstanding uses neutral styling and overdue status uses text. |
| #25 Imported terms | The installed prospective import change snapshots applicable client terms for new invoices. Historical rows and conflicting dates keep their existing values. |
| #26, #27 Invoice dates | The timeline identifies when Arrexia recorded the invoice and uses successful delivery evidence for send events. The issue date remains visible and native date inputs have readable month labels. |
| #28, #29 Payment details | IBAN settings validate syntax and check digits. The public invoice uses the statement-descriptor label. |
| #30 Nigeria and NGN | Nigeria, Lagos and NGN are supported in workspace settings. |
| #31, #32 Readability | Removed the cited internal branding source notes and improved contrast for the reported forms, tables, previews and cards. |

The retained USD snapshot reproduced 13 qualifying settlements, 416 issue-to-payment days and 26 signed days relative to due date. Insufficient history explained all $200,260 outside the weekly projection. No calculation defect surfaced. The screenshot's exact time and overwritten historical states remain unverified.

## Demonstrated defects

No open UI or calculation defect was demonstrated in the reviewed feedback and retained evidence.

## Optional product decision

**#2 Risk tiers.** The original report observed that six of eight overdue GBP invoices and the only overdue USD invoice were labeled High. It asked for a more selective “do this first” signal without specifying a tier formula or cap. The routed Collections and AR Focus screens now label the former priority filters and cards by overdue age alone (1–14, 15–59, and 60+ days). The separate AR Focus aging report uses 1–30, 31–60, and 61+ days. The age/amount review cue still uses at least 60 overdue days **or** at least 5,000 outstanding in invoice currency. Collection queues group by currency, then sort by escalation, outstanding amount, overdue days, and invoice ID. Escalation requires at least 30 overdue days **and** at least 5,000 outstanding in invoice currency. These mechanics address the triage concern. There is no demonstrated defect or outstanding acceptance rule for tier distribution.

If a more selective urgency label is wanted, the choice is to retain the current cues or add a separately defined, per-currency “act first” shortlist with an agreed size. Recommend retaining the released behavior unless user feedback shows the current queue and escalation cues are insufficient. [Aging filters](../lib/collections/overdueAging.ts) · [AR Focus](../app/%5BworkspaceId%5D/dashboard/_components/ArFocusView.tsx) · [Priority order](../lib/collections/priority.ts) · [Escalation rule](../lib/collections/portfolioSummary.ts)

## Deliberate deferrals

- **Finance DSO (#11).** Deferred until authoritative opening and closing trade receivables and net credit sales are available for the same 90 completed workspace-calendar days, per currency. The source must establish credit-sale classification, completeness and the effective treatment of credits, refunds, reversals, voids and corrections. With complete inputs and positive net credit sales, use average opening and closing receivables divided by net credit sales, multiplied by 90.
- **Automatic tone and consequences (#19, #20).** Lateness-driven automatic wording, fees, service suspension and handover require a separate policy. Released dates and follow-up text are approved per draft.
- **Historical invoice terms (#25).** Historical repair requires authoritative source records and separate review.
- **Private AI inputs (#17).** Private notes remain internal. Approved fixed wording is the released path.

## Optional enhancements

- **#16 In-app replies.** An inbox or forwarding workflow can build on verified workspace Reply-To.
- **#17, #19 Approval history.** Durable draft-approval auditing and bank settlement verification would be separate features.
- **#30 Additional markets.** Review KES, GHS, ZAR and other requested country and currency coverage separately from the released Nigeria and NGN support.

## Separate operational follow-up

- **Cron execution observability.** Release evidence verifies the configured schedules and deployment targets. Run-level execution and failure visibility is a separate operational task.
- **Email deliverability.** Verified workspace Reply-To and recorded send evidence cover routing and application behavior. Inbox placement and end-to-end delivery verification are separate operational tasks.
