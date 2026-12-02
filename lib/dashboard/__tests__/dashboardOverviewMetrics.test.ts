import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  calculateAveragePaymentTermsDays,
  averageObservedPaymentDays,
  getObservedPaymentDays,
  summarizeOverdueAging,
  sumPaymentsReceivedInLast30CalendarDays,
} from "@/app/[workspaceId]/dashboard/_utils/dashboardOverviewMetrics";
import { resolveWorkspaceEvaluationDate } from "@/lib/datetime/workspaceCalendar";

describe("dashboardOverviewMetrics", () => {
  it("measures issue to the balance-covering recorded payment in the last 90 business dates", () => {
    const invoices = [
      { id: "paid", totalAmount: 100, outstanding: 0, issueDate: "2026-01-02" },
      { id: "still-open", totalAmount: 100, outstanding: 1, issueDate: "2026-05-02" },
    ];
    const payment = (payment_date: string | null, amount: number, status: string | null, invoice_id = "paid") => ({
      invoice_id, amount, status, payment_date, created_at: "2026-06-02T00:01:00Z",
    });
    const observed = getObservedPaymentDays(invoices, [
      payment("2026-05-01", 100, "refunded"),
      payment("2026-06-03", 100, "completed"),
      { ...payment("2026-05-10", 70, "completed"), net_amount: 60 },
      payment("2026-05-20", 40, null),
      payment("2026-05-29", 100, "paid"),
      payment("2026-05-03", 100, "paid", "still-open"),
    ], "2026-06-02");
    assert.deepEqual([...observed], [["paid", 138]]);
    assert.equal(averageObservedPaymentDays(observed.values()), 138);
    assert.equal(averageObservedPaymentDays([0]), 0);
    assert.equal(averageObservedPaymentDays([]), null);
    assert.equal(getObservedPaymentDays(invoices, [
      payment("2026-05-29", 80, "paid"),
      payment(null, 20, "completed"),
    ], "2026-06-02").size, 0);
    assert.equal(getObservedPaymentDays(invoices, [
      payment("2026-06-03", 100, "completed"),
    ], "2026-06-02").size, 0);
  });

  it("does not count missing terms as zero days", () => {
    assert.equal(calculateAveragePaymentTermsDays([
      { outstanding: 0, issueDate: "2026-05-01", dueDate: null },
    ], new Date("2026-04-01")), null);
  });
  it("uses the workspace cutoff and omits ambiguous signed reversals", () => {
    const instant = new Date("2026-06-02T22:30:00Z");
    const amman = resolveWorkspaceEvaluationDate(instant, "Asia/Amman");
    const utc = resolveWorkspaceEvaluationDate(instant, "UTC");
    const invoices = [{ id: "paid", totalAmount: 100, outstanding: 0, issueDate: "2026-03-01" }];
    const payment = (payment_date: string, amount: number, status = "completed") =>
      ({ invoice_id: "paid", amount, payment_date, status, created_at: null });
    const fullPayment = payment("2026-06-03", 110);
    assert.deepEqual([...getObservedPaymentDays(invoices, [
      payment("2026-06-01", 110, "reversed"),
      payment("2026-06-02", 110, "failed"),
      fullPayment,
    ], amman)], [["paid", 94]]);
    assert.equal(getObservedPaymentDays(invoices, [fullPayment], utc).size, 0);
    assert.equal(getObservedPaymentDays(invoices, [fullPayment, payment("2026-06-03", -5)], amman).size, 0);
    assert.equal(getObservedPaymentDays(invoices, [payment("2026-02-30", 100)], utc).size, 0);
    assert.equal(getObservedPaymentDays(invoices, [payment("2026-03-06", 100)], amman).size, 1);
    assert.equal(getObservedPaymentDays(invoices, [payment("2026-03-05", 100)], amman).size, 0);
  });

  it("counts overdue balances once in the requested aging bands", () => {
    const invoices = [0, 1, 30, 31, 60, 61].map(overdueDays => ({ overdueDays, outstanding: overdueDays }));
    assert.deepEqual(summarizeOverdueAging(invoices), [
      { label: "1–30 days", count: 2, amount: 31 },
      { label: "31–60 days", count: 2, amount: 91 },
      { label: "61+ days", count: 1, amount: 61 },
    ]);
  });
  it("sums completed payments by payment business date in last 30 calendar days", () => {
    const now = new Date("2026-07-18T12:00:00.000Z");
    const result = sumPaymentsReceivedInLast30CalendarDays(
      [
        {
          amount: 100,
          net_amount: 95,
          payment_date: "2026-07-10",
          created_at: "2026-07-10T10:00:00.000Z",
          status: "completed",
        },
        {
          amount: 50,
          payment_date: "2026-06-01",
          created_at: "2026-06-01T10:00:00.000Z",
          status: "completed",
        },
        {
          amount: 200,
          payment_date: "2026-07-15",
          created_at: "2026-07-15T10:00:00.000Z",
          status: "pending",
        },
      ],
      "UTC",
      now
    );

    assert.equal(result.amount, 95);
    assert.equal(result.count, 1);
    assert.equal(result.windowEnd, "2026-07-18");
    assert.equal(result.windowStart, "2026-06-19");
  });

  it("returns null average payment terms when no fully paid invoices in window", () => {
    const windowStart = new Date("2026-04-01T00:00:00.000Z");
    const avg = calculateAveragePaymentTermsDays(
      [
        {
          outstanding: 100,
          issueDate: "2026-05-01",
          dueDate: "2026-05-31",
        },
      ],
      windowStart
    );
    assert.equal(avg, null);
  });

  it("calculates average issue-to-due days on fully paid invoices", () => {
    const windowStart = new Date("2026-04-01T00:00:00.000Z");
    const avg = calculateAveragePaymentTermsDays(
      [
        {
          outstanding: 0,
          issueDate: "2026-05-01",
          dueDate: "2026-05-31",
        },
        {
          outstanding: 0,
          issueDate: "2026-06-01",
          dueDate: "2026-06-16",
        },
      ],
      windowStart
    );
    assert.equal(avg, 23);
  });
});
