import assert from "node:assert/strict";
import { it } from "node:test";
import { COLLECTION_MESSAGE_ALREADY_PAID_DISCLAIMER } from "@/lib/collections/collectionMessageFormat";
import { resolveWorkspaceEvaluationDate } from "@/lib/datetime/workspaceCalendar";
import {
  addApprovedFinalNoticeLines,
  approvedFinalNoticeSchema,
  checkFinalNoticeInputAccess,
  createCollectionDraftRequestGuard,
  isRequestedPaymentDateCurrent,
} from "../finalNoticeInputs";

const approved = { requestedPaymentDate: "2026-12-02", nextStep: "manual_follow_up", confirmed: true } as const;

it("allows owners and admins and preserves ordinary drafting for other members", () => {
  for (const role of ["owner", "admin"]) {
    assert.equal(checkFinalNoticeInputAccess("final_notice", approved, role), null);
  }
  assert.equal(checkFinalNoticeInputAccess("final_notice", approved, "member"), "forbidden");
  assert.equal(checkFinalNoticeInputAccess("final_notice", approved, null), "forbidden");
  assert.equal(checkFinalNoticeInputAccess("firm", approved, "owner"), "validation");
  assert.equal(checkFinalNoticeInputAccess("final_notice", undefined, "member"), null);
});

it("requires explicit confirmation and rejects malformed dates or next steps", () => {
  assert.equal(approvedFinalNoticeSchema.safeParse(approved).success, true);
  for (const payload of [
    { ...approved, confirmed: false }, { ...approved, confirmed: undefined },
    { ...approved, nextStep: "charge_fee" }, { confirmed: true },
    { ...approved, requestedPaymentDate: "2026-02-29" },
    { ...approved, requestedPaymentDate: "2026-12-02T00:00:00Z" },
    { ...approved, requestedPaymentDate: "<script>2026-12-02</script>" },
    { ...approved, notes: "Private" },
  ]) {
    assert.equal(approvedFinalNoticeSchema.safeParse(payload).success, false);
  }
});

it("accepts today and later using the workspace business date", () => {
  const date = resolveWorkspaceEvaluationDate(new Date("2026-12-01T22:30:00Z"), "Asia/Amman");
  assert.equal(isRequestedPaymentDateCurrent("2026-12-01", date), false);
  assert.equal(isRequestedPaymentDateCurrent("2026-12-02", date), true);
  assert.equal(isRequestedPaymentDateCurrent("2026-12-03", date), true);
});

it("inserts only the selected lines without changing the contractual due date", () => {
  const intro = "Due date: Nov 27, 2026\n\nPlease let us know once payment has been arranged.";
  const footer = `${COLLECTION_MESSAGE_ALREADY_PAID_DISCLAIMER}\n\nThank you,\nAcme`;
  const draft = `${intro}\n\n${footer}`;
  const date = "Requested payment date: 2 December 2026.";
  const followUp = "If the balance remains outstanding, we may contact you again about this invoice.";
  assert.equal(addApprovedFinalNoticeLines(draft, undefined), draft);
  assert.equal(addApprovedFinalNoticeLines(draft, { confirmed: true, requestedPaymentDate: "2026-12-02" }), `${intro}\n\n${date}\n\n${footer}`);
  assert.equal(addApprovedFinalNoticeLines(draft, { confirmed: true, nextStep: "manual_follow_up" }), `${intro}\n\n${followUp}\n\n${footer}`);
  assert.equal(addApprovedFinalNoticeLines(draft, approved), `${intro}\n\n${date}\n${followUp}\n\n${footer}`);
});

it("invalidates in-flight results on an edit, close, or replacement request", async () => {
  const guard = createCollectionDraftRequestGuard();
  const drafts: string[] = [];
  const start = (message: string) => {
    const current = guard.begin();
    return Promise.resolve().then(() => { if (current()) drafts.push(message); });
  };
  const edited = start("old inputs");
  guard.invalidate();
  const closed = start("closed dialog");
  guard.invalidate();
  const replaced = start("old request");
  const latest = start("current request");
  await Promise.all([edited, closed, replaced, latest]);
  assert.deepEqual(drafts, ["current request"]);
});
