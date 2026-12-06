import "./testSetup";
import assert from "node:assert/strict";
import { afterEach, it, mock } from "node:test";
import { NextRequest } from "next/server";
import * as paidEmails from "../billingEmailDelivery";
import * as trialEmails from "../runTrialLifecycleEmails";
import * as admin from "@/lib/supabase/admin";
import { GET, POST } from "@/app/api/internal/billing/lifecycle/run/route";
const originalSecret = process.env.CRON_SECRET;
afterEach(() => { mock.restoreAll(); if (originalSecret === undefined) delete process.env.CRON_SECRET; else process.env.CRON_SECRET = originalSecret; });

function captureHistory() {
  const starts: Record<string, unknown>[] = [];
  const finishes: Record<string, unknown>[] = [];
  const ids: unknown[] = [];
  mock.method(admin, "supabaseAdmin", () => ({
    from(table: string) {
      assert.equal(table, "cron_job_runs");
      return {
        insert(row: Record<string, unknown>) {
          starts.push(row);
          return { abortSignal: async () => ({ error: null }) };
        },
        upsert(row: Record<string, unknown>, options: { onConflict: string }) {
          assert.equal(options.onConflict, "id");
          finishes.push(row);
          ids.push(row.id);
          return { abortSignal: async () => ({ error: null }) };
        },
      };
    },
  }));
  return { starts, finishes, ids };
}

it("recovers paid intent even if reminder enqueue and trial processing fail", async () => {
  const { starts, finishes, ids } = captureHistory();
  process.env.CRON_SECRET = "fixture-secret";
  const calls: string[] = [];
  mock.method(paidEmails, "enqueueAnnualBillingReminders", async () => { calls.push("enqueue"); throw new Error("fixture failure"); });
  mock.method(paidEmails, "runPaidBillingEmailRecovery", async () => { calls.push("paid"); return { attempted: 1, sent: 1, uncertain: 0, failed: 0 }; });
  mock.method(trialEmails, "runTrialLifecycleEmailsForAllWorkspaces", async () => { calls.push("trial"); throw new Error("fixture trial failure"); });
  const response = await GET(new NextRequest("https://fixture.invalid/api/internal/billing/lifecycle/run", { headers: { authorization: "Bearer fixture-secret" } }));
  const result = await response.json();
  assert.deepEqual(calls, ["enqueue", "paid", "trial"]);
  assert.equal(response.status, 500);
  assert.deepEqual(result.stageFailures, ["annual_reminder_enqueue", "trial_lifecycle"]);
  assert.equal(result.paidEmailRecovery.sent, 1);
  assert.equal(starts.length, 1);
  assert.deepEqual(ids, [starts[0].id]);
  assert.equal(finishes[0].outcome, "partial");
  const counts = finishes[0].counts as Record<string, unknown>;
  assert.equal(counts.annual_reminders_queued, null);
  assert.equal(counts.trial_subscriptions_scanned, null);
  assert.equal(counts.paid_recovery_emails_sent, 1);
  assert.doesNotMatch(JSON.stringify(finishes), /fixture (?:trial )?failure/);
});
it("does no queue, email, or history work without cron authorization", async () => {
  const { starts, finishes } = captureHistory();
  process.env.CRON_SECRET = "fixture-secret";
  mock.method(paidEmails, "enqueueAnnualBillingReminders", async () => { throw new Error("must not run"); });
  mock.method(paidEmails, "runPaidBillingEmailRecovery", async () => { throw new Error("must not run"); });
  mock.method(trialEmails, "runTrialLifecycleEmailsForAllWorkspaces", async () => { throw new Error("must not run"); });
  const response = await GET(new NextRequest("https://fixture.invalid/api/internal/billing/lifecycle/run"));
  assert.equal(response.status, 401);
  assert.deepEqual(starts, []);
  assert.deepEqual(finishes, []);
});

it("keeps HTTP 200 for paid uncertainty and records a failed run without confirmed progress", async () => {
  const { starts, finishes } = captureHistory();
  process.env.CRON_SECRET = "fixture-secret";
  mock.method(paidEmails, "enqueueAnnualBillingReminders", async () => 0);
  mock.method(paidEmails, "runPaidBillingEmailRecovery", async () => ({ attempted: 1, sent: 0, uncertain: 1, failed: 0 }));
  mock.method(trialEmails, "runTrialLifecycleEmailsForAllWorkspaces", async () => ({
    workspacesProcessed: 2, totalSent: 0, totalSkipped: 0, totalFailed: 0, workspaceResults: [], errors: [],
  }));
  const response = await POST(new NextRequest("https://fixture.invalid", {
    headers: { "x-cron-secret": "fixture-secret", "x-vercel-id": "iad1::safe-id" },
  }));
  assert.equal(response.status, 200);
  assert.equal((await response.json()).success, true);
  assert.equal(starts[0].request_id, "iad1::safe-id");
  assert.equal(finishes[0].outcome, "failed");
  const counts = finishes[0].counts as Record<string, unknown>;
  assert.equal(counts.paid_recovery_emails_uncertain, 1);
  assert.equal(counts.trial_subscriptions_scanned, 2);
  assert.equal(counts.trial_events_selected, 0);
});
