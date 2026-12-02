import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { validateCollectionMessageOutput } from "@/lib/ai/validateCollectionMessageOutput";

const invoiceNumber = "INV-100";
const outstandingFormatted = "$500.00";
const dueDateFormatted = "Jul 1, 2026";
const statusLine = "Status: 12 days overdue";

const validMessage = `Hello Acme Corp,

This is a payment reminder from FlowCollect LLC regarding invoice INV-100.
Outstanding: $500.00
Due date: Jul 1, 2026
Status: 12 days overdue

Please let us know once payment has been arranged.
If you have already paid, please contact us so we can reconcile your payment.

Thank you,
FlowCollect LLC
Powered by Arrexia
https://arrexia.app`;

describe("validateCollectionMessageOutput", () => {
  it("rejects model-supplied lines reserved for approved Final Notice inputs", () => {
    for (const line of [
      "Requested payment date: 31 December 2026.",
      "If the balance remains outstanding, we may contact you again about this invoice.",
    ]) {
      assert.deepEqual(validateCollectionMessageOutput({
        message: validMessage.replace("Thank you,", `${line}\n\nThank you,`),
        invoiceNumber, outstandingFormatted, dueDateFormatted, statusLine,
      }), { ok: false, reason: "unapproved_final_notice_line" });
    }
  });
  it("accepts the standalone disclaimer with valid prose in all four tones", () => {
    const openings = [
      "A friendly reminder about invoice INV-100.",
      "Please review the outstanding balance on invoice INV-100.",
      "Please arrange payment promptly for invoice INV-100.",
      "This is a final notice from FlowCollect LLC regarding invoice INV-100.",
    ];
    for (const opening of openings) {
      const message = validMessage
        .replace("This is a payment reminder from FlowCollect LLC regarding invoice INV-100.", opening)
        .replace(statusLine, "Status: Due today");
      assert.deepEqual(validateCollectionMessageOutput({
        message, invoiceNumber, outstandingFormatted, dueDateFormatted, statusLine: "Status: Due today",
      }), { ok: true, message });
    }
  });

  it("rejects duplicated, merged or dismissive already-paid disclaimers", () => {
    const disclaimer = "If you have already paid, please contact us so we can reconcile your payment.";
    const facts = { invoiceNumber, outstandingFormatted, dueDateFormatted, statusLine };
    assert.equal(validateCollectionMessageOutput({ ...facts, message: validMessage }).ok, true);
    for (const message of [
      validMessage.replace(disclaimer, `${disclaimer}\n${disclaimer}`),
      validMessage.replace(`\n${disclaimer}`, ` ${disclaimer}`),
      validMessage.replace(disclaimer, `${disclaimer}\nIf payment has already been made, kindly disregard this reminder.`),
    ]) {
      assert.equal(validateCollectionMessageOutput({ ...facts, message }).ok, false);
    }
  });
  it("requires exactly the authorized latest recorded payment line when available", () => {
    const facts = { invoiceNumber, outstandingFormatted, dueDateFormatted, statusLine };
    const date = "Jul 3, 2026";
    const withDate = validMessage.replace(statusLine, `${statusLine}\nLatest recorded payment: ${date}`);
    assert.equal(validateCollectionMessageOutput({ ...facts, message: withDate, latestPaymentDateFormatted: date }).ok, true);
    for (const message of [validMessage, withDate.replace(date, "Jul 4, 2026")]) {
      assert.deepEqual(validateCollectionMessageOutput({ ...facts, message, latestPaymentDateFormatted: date }), {
        ok: false, reason: "invalid_payment_history",
      });
    }
    assert.equal(validateCollectionMessageOutput({ ...facts, message: withDate }).ok, false);
    for (const message of [
      withDate.replace(`Due date: ${dueDateFormatted}`, `Due date: ${date}`),
      withDate.replace(`Due date: ${dueDateFormatted}`, `Due date: ${dueDateFormatted}\nDue date: ${date}`),
    ]) {
      assert.deepEqual(validateCollectionMessageOutput({ ...facts, message, latestPaymentDateFormatted: date }), {
        ok: false, reason: "missing_due_date",
      });
    }
  });
  it("J — valid message with official URL is accepted", () => {
    const result = validateCollectionMessageOutput({
      message: validMessage,
      invoiceNumber,
      outstandingFormatted,
      dueDateFormatted,
      statusLine,
    });
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.message, validMessage);
    }
  });

  it("K — missing invoice number rejected", () => {
    const result = validateCollectionMessageOutput({
      message: validMessage.replace("INV-100", "INV-999"),
      invoiceNumber,
      outstandingFormatted,
      dueDateFormatted,
      statusLine,
    });
    assert.equal(result.ok, false);
  });

  it("L — changed/missing outstanding rejected", () => {
    const result = validateCollectionMessageOutput({
      message: validMessage.replace("$500.00", "$999.00"),
      invoiceNumber,
      outstandingFormatted,
      dueDateFormatted,
      statusLine,
    });
    assert.equal(result.ok, false);
  });

  it("M — HTML rejected", () => {
    const result = validateCollectionMessageOutput({
      message: `${validMessage}<script>alert(1)</script>`,
      invoiceNumber,
      outstandingFormatted,
      dueDateFormatted,
      statusLine,
    });
    assert.equal(result.ok, false);
  });

  it("N — unexpected URL rejected", () => {
    const result = validateCollectionMessageOutput({
      message: `${validMessage}\nPay at https://evil.example/pay`,
      invoiceNumber,
      outstandingFormatted,
      dueDateFormatted,
      statusLine,
    });
    assert.equal(result.ok, false);
  });

  it("O — excessive length rejected", () => {
    const result = validateCollectionMessageOutput({
      message: `${validMessage}${"x".repeat(1300)}`,
      invoiceNumber,
      outstandingFormatted,
      dueDateFormatted,
      statusLine,
    });
    assert.equal(result.ok, false);
  });

  it("wrong overdue status rejected", () => {
    const result = validateCollectionMessageOutput({
      message: validMessage.replace(statusLine, "Status: 99 days overdue"),
      invoiceNumber,
      outstandingFormatted,
      dueDateFormatted,
      statusLine,
    });
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.reason, "missing_status");
    }
  });

  it("missing status line rejected", () => {
    const result = validateCollectionMessageOutput({
      message: validMessage.replace(`${statusLine}\n\n`, ""),
      invoiceNumber,
      outstandingFormatted,
      dueDateFormatted,
      statusLine,
    });
    assert.equal(result.ok, false);
  });

  it("duplicated Arrexia URL rejected", () => {
    const result = validateCollectionMessageOutput({
      message: `${validMessage}\nhttps://arrexia.app`,
      invoiceNumber,
      outstandingFormatted,
      dueDateFormatted,
      statusLine,
    });
    assert.equal(result.ok, false);
  });

  it("duplicated footer rejected", () => {
    const result = validateCollectionMessageOutput({
      message: validMessage.replace(
        "Powered by Arrexia",
        "Powered by Arrexia\nPowered by Arrexia"
      ),
      invoiceNumber,
      outstandingFormatted,
      dueDateFormatted,
      statusLine,
    });
    assert.equal(result.ok, false);
  });
});
