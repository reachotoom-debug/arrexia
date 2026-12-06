import "server-only";

import { randomUUID } from "node:crypto";
import { supabaseAdmin } from "@/lib/supabase/admin";

type Job = "reminders" | "billing_lifecycle";
export type CronStage = "annual_reminder_enqueue" | "paid_email_recovery" | "trial_lifecycle";
export type CronReason = "run_exception" | "stage_failed" | "item_failed" | "delivery_uncertain" | "processing_error";

export type CronRunSummary = {
  outcome: "completed" | "partial" | "failed";
  counts: Record<string, number | null> | null;
  stageFailures?: CronStage[];
  errorReasons?: CronReason[];
};

const writeTimeoutMs = 500;

function boundedIdentifier(value: string | null | undefined): string | null {
  return value && value.length <= 255 && /^[a-z0-9._:-]+$/i.test(value) ? value : null;
}

async function writeHistory(
  job: Job,
  id: string,
  phase: "start" | "finish",
  write: (signal: AbortSignal) => PromiseLike<{ error: unknown }>
): Promise<boolean> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reason: "deadline" | "write_error" | "exception" = "write_error";
  try {
    const deadline = new Promise<false>((resolve) => {
      timer = setTimeout(() => {
        reason = "deadline";
        resolve(false);
        controller.abort();
      }, writeTimeoutMs);
    });
    const written = await Promise.race([deadline, Promise.resolve(write(controller.signal)).then(({ error }) => !error)]);
    if (written) return true;
  } catch {
    reason = "exception";
  } finally {
    clearTimeout(timer);
  }
  console.warn("[CronRunHistory] write unsuccessful", { job, runId: id, phase, reason });
  return false;
}

export async function withCronRunHistory<T>(
  job: Job,
  headers: Pick<Headers, "get">,
  run: () => Promise<{ response: T; history: CronRunSummary }>
): Promise<T> {
  const id = randomUUID();
  const identity = {
    id,
    job,
    started_at: new Date().toISOString(),
    deployment_id: boundedIdentifier(process.env.VERCEL_DEPLOYMENT_ID),
    deployment_host: boundedIdentifier(process.env.VERCEL_URL),
    request_id: boundedIdentifier(headers.get("x-vercel-id")),
  };
  console.info("[CronRunHistory] started", { job, runId: id, requestId: identity.request_id });
  // A late start insert cannot replace a terminal row with the same primary key.
  await writeHistory(job, id, "start", (signal) =>
    supabaseAdmin().from("cron_job_runs").insert({ ...identity, outcome: "running" }).abortSignal(signal)
  );

  async function finish(history: CronRunSummary) {
    console.info("[CronRunHistory] finished", { job, runId: id, outcome: history.outcome });
    const row = {
      ...identity,
      finished_at: new Date().toISOString(),
      outcome: history.outcome,
      counts: history.counts,
      stage_failures: history.stageFailures ?? [],
      error_reasons: history.errorReasons ?? [],
    };
    // Recover a missing start row and allow one retry of the same terminal write
    // if its acknowledgement is lost. Only history storage is retried.
    const persist = (signal: AbortSignal) =>
      supabaseAdmin().from("cron_job_runs").upsert(row, { onConflict: "id" }).abortSignal(signal);
    if (!(await writeHistory(job, id, "finish", persist))) {
      await writeHistory(job, id, "finish", persist);
    }
  }

  let result: Awaited<ReturnType<typeof run>>;
  // Abrupt termination may prevent either terminal attempt. A remaining
  // running row records an unknown outcome, including after a runtime timeout.
  try {
    result = await run();
  } catch (error) {
    await finish({ outcome: "failed", counts: null, errorReasons: ["run_exception"] });
    throw error;
  }
  await finish(result.history);
  return result.response;
}
