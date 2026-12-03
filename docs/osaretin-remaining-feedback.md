# Osaretin feedback checklist

Baseline is released and reconciled `8fc0261`. Items were checked against Osaretin's original `Arrexia_Test_Feedback.docx` dated 25 October 2026.

| Items | Classification and next step |
| --- | --- |
| #8 payment timing | Implemented locally. Client details show observed days to full payment and early/late timing beside contractual terms, by currency, with a 90-day workspace calendar window and qualifying invoice counts. |
| #9 expected payment dates | Customer-reported invoice commitments are released. Internal estimates and bounded, per-currency weekly projected receipts are implemented locally. Contractual due dates, promises and estimates are separate. Projection excludes collection holds and caps hold checks at 50 per currency. |
| #10 collection rate | Implemented locally. Overview shows the due-to-date collection rate beside the lifetime rate, with paid and issued amounts per currency for invoices due through the workspace business date. Paid value is capped per invoice. |
| #11 DSO | Finance DSO is deferred pending authoritative data. Existing records cannot reliably reconstruct historical receivables or net credit sales for the same period. Performance shows observed Days to Pay and days relative to the due date by full-payment month and client, per currency, over a 90-day window. |
| #12 aging summary | Added the requested AR Focus table for 1–30, 31–60 and 61+ days, with counts and overdue outstanding in the selected currency. |
| #13 overdue clients | Amounts already display. Added shares of the full selected-currency overdue total. |
| #14 status chart | Confirmed the chart uses full invoice values. Labeled the chart and series accordingly, and included overdue part-paid invoices in the overdue group. |
| #15 payments line | Straight line and all month labels on the Performance chart. The chart scrolls within its own container when needed. |
| #17 AI history | Implemented locally and verified in an isolated production-mode app. AI Assist shows internal 90-day recorded payment history for the invoice's workspace, customer and currency. Owners and admins can confirm one fixed customer-facing topic per draft. History, the topic selection and private collection data stay outside the model payload. The app inserts approved wording after validation and discards drafts if a hold appears during generation. Approval history and bank settlement verification remain outside scope. |
| #19 tone | Four tones and neutral reminder fallbacks are live. The reconciliation disclaimer and Final Notice AI opening are corrected locally. Owners and admins can approve an optional requested payment date and manual follow-up for one draft. Approval history and automated follow-up are outside this scope. |
| #22 payment records | Clarified the record-share KPI and separated payment dates from record creation timestamps. |
| #23 phone | Restore the matching country dial prefix on legacy international numbers in client cards and invoice detail. Stored destinations are preserved. |
| #24 balances | Keep total outstanding neutral and identify overdue clients with text. Selection checkboxes remain available. |
| #25 imported terms | Prospective migration passed rollback-only PostgreSQL 17 fixture checks. Release application remains pending. Historical rows and conflicting dates are preserved. |
| #26 timeline | Show when Arrexia recorded the invoice. A successful delivery log supplies send evidence. Historical issue dates stay in Invoice Details. |
| #27 dates | Show the month as a word beside native invoice date controls. |
| #28 IBAN | Validate structure and check digits when saving workspace payment settings. This does not verify an account exists. |
| #30 Nigeria | Add Nigeria, Lagos and NGN in workspace settings. Preserve saved currency choices and reject missing or invalid submissions. Additional countries and currencies remain outside this batch. |

## Product decisions

- **Expected payment date.** Customer-reported commitments are recorded explicitly. Any future estimate needs its own label and evidence rules, separate from commitments and contractual due dates.
- **Collection performance.** A fixed-horizon cohort measure remains a separate product decision. Overview reports lifetime and due-to-date rates alongside calendar-period receipts.
- **Finance DSO.** A future release requires authoritative opening and closing trade receivables and net credit sales for the same 90 completed workspace-calendar days, per currency. The source must document completeness, credit-sale classification, and the effective treatment of credits, refunds, reversals, voids and corrections. With those inputs and positive net credit sales, calculate average opening and closing receivables divided by net credit sales, multiplied by 90.
