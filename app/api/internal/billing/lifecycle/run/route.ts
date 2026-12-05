/**
 * Internal API endpoint for paid and trial billing lifecycle email processing.
 *
 * GET /api/internal/billing/lifecycle/run  — Vercel Cron (Authorization: Bearer CRON_SECRET)
 * POST /api/internal/billing/lifecycle/run — legacy/manual trigger (Bearer or x-cron-secret)
 */

import { NextRequest, NextResponse } from "next/server";
import { runTrialLifecycleEmailsForAllWorkspaces } from "@/lib/billing/runTrialLifecycleEmails";
import { verifyCronReminderAuth } from "@/lib/reminders/cronAuth";
import { enqueueAnnualBillingReminders, runPaidBillingEmailRecovery } from "@/lib/billing/billingEmailDelivery";
import { withCronRunHistory, type CronReason, type CronRunSummary, type CronStage } from "@/lib/ops/cronRunHistory";

async function handleLifecycleRun(): Promise<{ response: NextResponse; history: CronRunSummary }> {
  console.log(
    "[TrialLifecycleCron] Starting lifecycle run at",
    new Date().toISOString()
  );
  const startTime = Date.now();

  const stageFailures: CronStage[] = [];
  // Independent paid stages run first so trial failures cannot strand paid intent.
  const annualRemindersQueued = await enqueueAnnualBillingReminders().catch(() => {
    stageFailures.push("annual_reminder_enqueue"); return null;
  });
  const paidEmailRecovery = await runPaidBillingEmailRecovery().catch(() => {
    stageFailures.push("paid_email_recovery"); return null;
  });
  const result = await runTrialLifecycleEmailsForAllWorkspaces().catch(() => {
    stageFailures.push("trial_lifecycle"); return null;
  });

  const duration = Date.now() - startTime;
  console.log(
    `[TrialLifecycleCron] Completed in ${duration}ms. ` +
      `Processed ${result?.workspacesProcessed ?? 0} trial workspaces, ` +
      `sent ${result?.totalSent ?? 0}, stage failures ${stageFailures.length}`
  );

  const response = NextResponse.json({
    success: stageFailures.length === 0,
    timestamp: new Date().toISOString(),
    durationMs: duration,
    summary: {
      workspacesProcessed: result?.workspacesProcessed ?? 0,
      totalSent: result?.totalSent ?? 0,
      totalSkipped: result?.totalSkipped ?? 0,
      totalFailed: result?.totalFailed ?? 0,
      errorsCount: result?.errors.length ?? 0,
    },
    workspaceResults: result?.workspaceResults ?? [],
    errors: result?.errors ?? [],
    stageFailures,
    annualRemindersQueued: annualRemindersQueued ?? 0,
    paidEmailRecovery,
  }, { status: stageFailures.length ? 500 : 200 });

  // The trial runner reports these reservation and owner lookup outcomes as skips.
  const trialSkipReasons = result?.workspaceResults.flatMap(workspace =>
    workspace.details.filter(detail => detail.outcome === "skipped").map(detail => detail.reason)
  ) ?? [];
  const errorReasons: CronReason[] = [];
  if (stageFailures.length > 0) errorReasons.push("stage_failed");
  if ((paidEmailRecovery?.failed ?? 0) > 0 || (result?.totalFailed ?? 0) > 0) {
    errorReasons.push("item_failed");
  }
  if ((paidEmailRecovery?.uncertain ?? 0) > 0 || trialSkipReasons.includes("in_progress")) {
    errorReasons.push("delivery_uncertain");
  }
  if (result?.errors.length || trialSkipReasons.some(reason =>
    reason === "missing_table" || reason === "reservation_failed" || reason === "lookup_failed" || reason === "no_owner"
  )) {
    errorReasons.push("processing_error");
  }
  const hasProgress = (annualRemindersQueued ?? 0) > 0 ||
    (paidEmailRecovery?.sent ?? 0) > 0 ||
    (result?.totalSent ?? 0) > 0;

  return {
    response,
    history: {
      outcome: errorReasons.length === 0 ? "completed" : hasProgress ? "partial" : "failed",
      counts: {
        annual_reminders_queued: annualRemindersQueued,
        paid_recovery_emails_attempted: paidEmailRecovery?.attempted ?? null,
        paid_recovery_emails_sent: paidEmailRecovery?.sent ?? null,
        paid_recovery_emails_failed: paidEmailRecovery?.failed ?? null,
        paid_recovery_emails_uncertain: paidEmailRecovery?.uncertain ?? null,
        trial_subscriptions_scanned: result?.workspacesProcessed ?? null,
        trial_events_selected: result?.workspaceResults.reduce((sum, workspace) => sum + workspace.eventsAttempted.length, 0) ?? null,
        trial_emails_sent: result?.totalSent ?? null,
        trial_events_skipped: result?.totalSkipped ?? null,
        trial_events_failed: result?.totalFailed ?? null,
      },
      stageFailures,
      errorReasons,
    },
  };
}

function unauthorizedResponse(
  auth: Extract<ReturnType<typeof verifyCronReminderAuth>, { ok: false }>
) {
  if (auth.status === 500) {
    console.error("[TrialLifecycleCron] CRON_SECRET environment variable is not set");
  } else {
    console.warn("[TrialLifecycleCron] Unauthorized access attempt");
  }
  return NextResponse.json({ success: false, error: auth.error }, { status: auth.status });
}

export async function GET(req: NextRequest) {
  try {
    const auth = verifyCronReminderAuth(req.headers);
    if (!auth.ok) {
      return unauthorizedResponse(auth);
    }
    return await withCronRunHistory("billing_lifecycle", req.headers, handleLifecycleRun);
  } catch (err) {
    console.error("[TrialLifecycleCron] Unexpected error:", err);
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "Unexpected error",
      },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const auth = verifyCronReminderAuth(req.headers);
    if (!auth.ok) {
      return unauthorizedResponse(auth);
    }
    return await withCronRunHistory("billing_lifecycle", req.headers, handleLifecycleRun);
  } catch (err) {
    console.error("[TrialLifecycleCron] Unexpected error:", err);
    return NextResponse.json(
      {
        success: false,
        error: err instanceof Error ? err.message : "Unexpected error",
      },
      { status: 500 }
    );
  }
}
