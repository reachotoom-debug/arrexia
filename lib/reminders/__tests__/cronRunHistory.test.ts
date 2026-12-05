import "@/lib/test/nodeTestSetup";

import assert from "node:assert/strict";
import { afterEach, it, mock } from "node:test";
import { NextRequest } from "next/server";
import { GET, POST } from "@/app/api/internal/reminders/run/route";
import * as reminders from "@/lib/reminders/run-reminders";
import * as admin from "@/lib/supabase/admin";

const originalSecret = process.env.CRON_SECRET;
afterEach(() => {
  mock.restoreAll();
  if (originalSecret === undefined) delete process.env.CRON_SECRET;
  else process.env.CRON_SECRET = originalSecret;
});

function request() {
  process.env.CRON_SECRET = "fixture-secret";
  return new NextRequest("https://fixture.invalid", { headers: { authorization: "Bearer fixture-secret" } });
}

const emptyResult = {
  workspacesProcessed: 0,
  totalInvoicesProcessed: 0,
  totalRemindersSent: 0,
  totalRemindersFailed: 0,
  totalRemindersUncertain: 0,
  workspaceResults: [],
  errors: [],
};

function mockHistory(mode: "normal" | "start-timeout" | "finish-timeout" | "start-error" | "finish-error") {
  const updates: Record<string, unknown>[] = [];
  const signals: AbortSignal[] = [];
  function write(phase: "start" | "finish", signal: AbortSignal) {
    signals.push(signal);
    if (mode === `${phase}-timeout`) return new Promise(() => {});
    return Promise.resolve({ error: mode === `${phase}-error` ? new Error("fixture write error") : null });
  }
  const from = mock.method(admin, "supabaseAdmin", () => ({
    from: () => ({
      insert: () => ({ abortSignal: (signal: AbortSignal) => write("start", signal) }),
      update: (row: Record<string, unknown>) => {
        updates.push(row);
        return { eq: () => ({ abortSignal: (signal: AbortSignal) => write("finish", signal) }) };
      },
    }),
  }));
  return { updates, signals, from };
}

for (const mode of ["start-timeout", "finish-timeout", "start-error", "finish-error"] as const) {
  it(`preserves the reminder response and runs business processing once with a logging ${mode}`, { timeout: 2500 }, async () => {
    const { updates, signals } = mockHistory(mode);
    const run = mock.method(reminders, "runDueRemindersForAllWorkspaces", async () => emptyResult);

    const response = await GET(request());
    assert.equal(response.status, 200);
    assert.equal((await response.json()).status, "success");
    assert.equal(run.mock.callCount(), 1);
    assert.equal(updates.length, mode.startsWith("start") ? 0 : 1);
    assert.equal(signals.at(-1)?.aborted, mode.endsWith("timeout"));
  });
}

it("logs eligible occurrences and uncertainty while preserving a partial POST response", async () => {
  const { updates } = mockHistory("normal");
  mock.method(reminders, "runDueRemindersForAllWorkspaces", async () => ({
    ...emptyResult,
    workspacesProcessed: 1,
    totalInvoicesProcessed: 3,
    totalRemindersSent: 1,
    totalRemindersUncertain: 1,
    workspaceResults: [{
      workspaceId: "fixture-workspace",
      candidatesEligible: 3,
      invoicesProcessed: 3,
      remindersSent: 1, remindersSkipped: 1, remindersUncertain: 1, remindersFailed: 0,
      warnings: [], errors: [],
    }],
  }));
  const response = await POST(request());
  assert.equal(response.status, 200);
  assert.equal((await response.json()).status, "partial");
  assert.equal(updates[0].outcome, "partial");
  assert.deepEqual(updates[0].counts, {
    workspaces_processed: 1,
    invoices_scanned: null,
    eligible_reminder_occurrences: 3,
    reminders_sent: 1,
    reminders_skipped: 1,
    reminders_failed: 0,
    reminders_uncertain: 1,
  });
});

it("records a thrown reminder runner as failed without counts or raw error text", async () => {
  const { updates } = mockHistory("normal");
  mock.method(reminders, "runDueRemindersForAllWorkspaces", async () => { throw new Error("fixture private detail"); });
  const response = await GET(request());
  assert.equal(response.status, 500);
  assert.equal((await response.json()).error, "fixture private detail");
  assert.equal(updates[0].outcome, "failed");
  assert.equal(updates[0].counts, null);
  assert.deepEqual(updates[0].error_reasons, ["run_exception"]);
  assert.doesNotMatch(JSON.stringify(updates), /private detail/);
});

it("records unavailable aggregates as null for a failed workspace scan", async () => {
  const { updates } = mockHistory("normal");
  mock.method(reminders, "runDueRemindersForAllWorkspaces", async () => ({
    ...emptyResult, errors: [{ workspaceId: "all", error: "fixture scan failure" }],
  }));
  const response = await GET(request());
  assert.equal(response.status, 500);
  assert.equal(updates[0].outcome, "failed");
  assert.ok(Object.values(updates[0].counts as object).every(value => value === null));
});
