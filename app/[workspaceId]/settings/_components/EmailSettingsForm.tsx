"use client";

import { useId, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { useRouter } from "next/navigation";
import type { z } from "zod";
import { Button } from "@/components/ui/button";
import { emailSettingsSchema, type EmailSettingsFormValues } from "@/lib/schemas/settings";
import type { WorkspaceSettings } from "@/lib/settings/loadSettings";
import { saveEmailSettings, testEmailSettings } from "../actions";
import { SettingsCard } from "./SettingsCard";

type Feedback = { error: boolean; message: string };
type InputValues = z.input<typeof emailSettingsSchema>;

const inputClass = "w-full rounded-lg border border-slate-300 px-3 py-2 text-sm outline-none focus:ring-2 focus:ring-blue-600 disabled:bg-slate-50";
const resolveEmailSettings = zodResolver(emailSettingsSchema);
const smtpFields = [
  { name: "fromName", label: "Reminder sender name", autoComplete: "organization" },
  { name: "fromEmail", label: "Reminder sender email", type: "email", autoComplete: "email" },
  { name: "smtpHost", label: "SMTP host", placeholder: "smtp.example.com" },
  { name: "smtpPort", label: "SMTP port", placeholder: "587", inputMode: "numeric" },
  { name: "smtpUser", label: "SMTP username", autoComplete: "username" },
  { name: "smtpPassword", label: "SMTP password", type: "password", autoComplete: "new-password" },
] as const;

function ActionFeedback({ pending, feedback }: { pending?: string; feedback: Feedback | null }) {
  return (
    <>
      <p role="status" className="text-sm text-slate-700">{pending ?? (!feedback?.error ? feedback?.message : null)}</p>
      {!pending && feedback?.error && <p role="alert" className="text-sm text-red-700">{feedback.message}</p>}
    </>
  );
}

export function EmailSettingsForm({ workspaceId, settings, managedSenders }: {
  workspaceId: string;
  settings: WorkspaceSettings;
  managedSenders: { invoice: string; reminder: string; support: string };
}) {
  const router = useRouter();
  const id = useId();
  const [testing, setTesting] = useState(false);
  const [testFeedback, setTestFeedback] = useState<Feedback | null>(null);
  const [saveFeedback, setSaveFeedback] = useState<Feedback | null>(null);
  const { register, control, handleSubmit, reset, getValues, formState: { errors, isSubmitting } } =
    useForm<InputValues, unknown, EmailSettingsFormValues>({
      resolver: (values, context, options) => resolveEmailSettings(
        values.provider === "resend" ? { ...values, fromName: "", fromEmail: "" } : values,
        context,
        options,
      ),
      defaultValues: {
        provider: settings.email.provider,
        fromName: settings.email.fromName,
        fromEmail: settings.email.fromEmail,
        smtpHost: settings.email.smtpHost ?? "",
        smtpPort: settings.email.smtpPort?.toString() ?? "",
        smtpUser: settings.email.smtpUser ?? "",
        smtpPassword: "",
        smtpUseTls: settings.email.smtpUseTls ?? true,
      },
    });
  const smtp = useWatch({ control, name: "provider" }) === "smtp";
  const busy = isSubmitting || testing;

  async function save(values: EmailSettingsFormValues) {
    setSaveFeedback(null);
    try {
      const result = await saveEmailSettings(workspaceId, values);
      if (!result.success) {
        setSaveFeedback({ error: true, message: result.error || "Email settings could not be saved." });
        return;
      }
      reset({ ...getValues(), smtpPassword: "" });
      setSaveFeedback({ error: false, message: "Email settings saved." });
      router.refresh();
    } catch {
      setSaveFeedback({ error: true, message: "Email settings could not be saved. Try again." });
    }
  }

  async function testEmail() {
    setTesting(true);
    setTestFeedback(null);
    try {
      const result = await testEmailSettings(workspaceId);
      setTestFeedback(result.success
        ? { error: false, message: "Test email submitted. Check your account inbox." }
        : { error: true, message: result.error || "The test email could not be sent." });
    } catch {
      setTestFeedback({ error: true, message: "The test email could not be sent. Try again." });
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="min-w-0 space-y-6">
      <form onSubmit={handleSubmit(save, () => setSaveFeedback({
        error: true,
        message: smtp ? "Check the SMTP fields and try saving again." : "Choose a reminder sending method and try again.",
      }))}>
        <SettingsCard title="Email sending" footer={
          <div className="space-y-2">
            <Button type="submit" disabled={busy}>{isSubmitting ? "Saving settings…" : "Save email settings"}</Button>
            <ActionFeedback pending={isSubmitting ? "Saving email settings…" : undefined} feedback={saveFeedback} />
          </div>
        }>
          <fieldset disabled={busy} className="min-w-0 space-y-2">
            <legend className="text-sm font-semibold text-slate-900">Reminder sending method</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-2 text-sm text-slate-700">
              <label className="flex items-center gap-2">
                <input type="radio" value="resend" {...register("provider")} /> Managed sending
              </label>
              <label className="flex items-center gap-2">
                <input type="radio" value="smtp" {...register("provider")} /> Custom SMTP
              </label>
            </div>
          </fieldset>
          <dl className="grid gap-3 rounded-lg bg-slate-50 p-3 text-sm sm:grid-cols-2 sm:p-4">
            <div className="min-w-0">
              <dt className="text-xs font-medium text-slate-600">Invoice sender</dt>
              <dd className="wrap-anywhere">{managedSenders.invoice}</dd>
            </div>
            {!smtp && <div className="min-w-0">
              <dt className="text-xs font-medium text-slate-600">Reminder sender</dt>
              <dd className="wrap-anywhere">{managedSenders.reminder}</dd>
            </div>}
          </dl>
          {smtp && (
            <fieldset disabled={busy} className="min-w-0 space-y-4">
              <legend className="mb-2 text-sm font-semibold text-slate-900">Custom SMTP for reminders</legend>
              <div className="grid gap-4 sm:grid-cols-2">
                {smtpFields.map(({ name, label, ...props }) => {
                  const fieldId = `${id}-${name}`;
                  const error = errors[name];
                  const password = name === "smtpPassword";
                  const description = error ? `${fieldId}-error` : password ? `${fieldId}-hint` : undefined;
                  return (
                    <div key={name} className="min-w-0 space-y-1">
                      <label htmlFor={fieldId} className="block text-sm font-medium text-slate-700">{label}</label>
                      <input id={fieldId} className={inputClass} aria-invalid={!!error}
                        aria-describedby={description} {...props} {...register(name)} />
                      {password && (
                        <p id={`${fieldId}-hint`} className="text-xs text-slate-600">
                          {settings.email.smtpPasswordSet ? "Leave blank to keep the saved password." : "Enter a password if your SMTP server requires one."}
                        </p>
                      )}
                      {error && <p id={`${fieldId}-error`} role="alert" className="text-xs text-red-700">{error.message}</p>}
                    </div>
                  );
                })}
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" {...register("smtpUseTls")} /> Use TLS/SSL
              </label>
            </fieldset>
          )}
        </SettingsCard>
      </form>

      <SettingsCard title="Test email" description="Send a managed test message to your account email. This does not test custom SMTP.">
        <p className="wrap-anywhere text-sm text-slate-600">Test and verification sender: {managedSenders.support}</p>
        <Button type="button" variant="outline" disabled={busy} onClick={() => void testEmail()}>
          {testing ? "Sending test email…" : "Send test email"}
        </Button>
        <ActionFeedback pending={testing ? "Sending test email…" : undefined} feedback={testFeedback} />
      </SettingsCard>
    </div>
  );
}
