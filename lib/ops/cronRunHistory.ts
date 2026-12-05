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
  try {
    const deadline = new Promise<false>((resolve) => {
      timer = setTimeout(() => {
        resolve(false);
        controller.abort();
      }, writeTimeoutMs);
    });
    const written = await Promise.race([deadline, Promise.resolve(write(controller.signal)).then(({ error }) => !error)]);
    if (written) return true;
  } catch {
    // History storage is independent of the job.
  } finally {
    clearTimeout(timer);
  }
  console.warn("[CronRunHistory] write unsuccessful", { job, runId: id, phase });
  return false;
}

export async function withCronRunHistory<T>(
  job: Job,
  headers: Pick<Headers, "get">,
  run: () => Promise<{ response: T; history: CronRunSummary }>
): Promise<T> {
  const id = randomUUID();
  const startedAt = new Date().toISOString();
  console.info("[CronRunHistory] started", { job, runId: id });
  const recorded = await writeHistory(job, id, "start", (signal) =>
    supabaseAdmin().from("cron_job_runs").insert({
      id,
      job,
      started_at: startedAt,
      deployment_id: boundedIdentifier(process.env.VERCEL_DEPLOYMENT_ID),
      deployment_host: boundedIdentifier(process.env.VERCEL_URL),
      request_id: boundedIdentifier(headers.get("x-vercel-id")),
      outcome: "running",
    }).abortSignal(signal)
  );

  async function finish(history: CronRunSummary) {
    console.info("[CronRunHistory] finished", { job, runId: id, outcome: history.outcome });
    if (!recorded) return;
    await writeHistory(job, id, "finish", (signal) =>
      supabaseAdmin().from("cron_job_runs").update({
        finished_at: new Date().toISOString(),
        outcome: history.outcome,
        counts: history.counts,
        stage_failures: history.stageFailures ?? [],
        error_reasons: history.errorReasons ?? [],
      }).eq("id", id).abortSignal(signal)
    );
  }

  let result: Awaited<ReturnType<typeof run>>;
  try {
    result = await run();
  } catch (error) {
    await finish({ outcome: "failed", counts: null, errorReasons: ["run_exception"] });
    throw error;
  }
  await finish(result.history);
  return result.response;
}
