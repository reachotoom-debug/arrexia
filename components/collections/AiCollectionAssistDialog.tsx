"use client";

import { useEffect, useState, useTransition } from "react";
import clsx from "clsx";
import { Sparkles, Loader2, Copy, MessageCircle } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/use-toast";
import { generateCollectionMessageAction } from "@/app/[workspaceId]/actions/generateCollectionMessage";
import { resolveInternationalWhatsAppDigits } from "@/lib/whatsapp/buildWhatsAppClickToChatUrl";
import { prepareCollectionWhatsApp } from "@/app/[workspaceId]/collections/privateCollectionActions";
import { collectionHoldMessage, collectionHoldUnavailableMessage } from "@/lib/collections/holdStatus";
import { createCollectionDraftRequestGuard } from "@/lib/ai/finalNoticeInputs";
import {
  COLLECTION_MESSAGE_TONES,
  type CollectionMessageTone,
} from "@/lib/ai/types";

type AiCollectionAssistDialogProps = {
  workspaceId: string;
  invoiceId: string;
  clientPhone: string | null | undefined;
  clientCountry?: string | null;
  canApproveFinalNotice?: boolean;
  variant?: "link" | "button";
};

const TONE_LABELS: Record<CollectionMessageTone, string> = {
  friendly: "Friendly",
  professional: "Professional",
  firm: "Firm",
  final_notice: "Final Notice",
};

export function AiCollectionAssistDialog({
  workspaceId,
  invoiceId,
  clientPhone,
  clientCountry,
  canApproveFinalNotice = false,
  variant = "link",
}: AiCollectionAssistDialogProps) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [tone, setTone] = useState<CollectionMessageTone>("professional");
  const [message, setMessage] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [requestedPaymentDate, setRequestedPaymentDate] = useState("");
  const [nextStep, setNextStep] = useState<"" | "manual_follow_up">("");
  const [confirmed, setConfirmed] = useState(false);
  const [requestGuard] = useState(createCollectionDraftRequestGuard);
  useEffect(() => requestGuard.invalidate, [requestGuard]);

  const showApprovedInputs = canApproveFinalNotice && tone === "final_notice";
  const hasApprovedInputs = showApprovedInputs && Boolean(requestedPaymentDate || nextStep);

  const [preparingWhatsApp, startWhatsAppPreparation] = useTransition();
  const hasWhatsAppPhone = Boolean(resolveInternationalWhatsAppDigits(clientPhone, clientCountry));

  const invalidateDraft = () => {
    requestGuard.invalidate();
    setMessage(null);
    setIsGenerating(false);
    setConfirmed(false);
  };

  const clearApprovedInputs = () => {
    invalidateDraft();
    setRequestedPaymentDate("");
    setNextStep("");
  };

  const handleOpenChange = (nextOpen: boolean) => {
    setOpen(nextOpen);
    if (!nextOpen) {
      clearApprovedInputs();
      setTone("professional");
    }
  };

  const handleGenerate = async () => {
    if (isGenerating || (hasApprovedInputs && !confirmed)) return;

    const isCurrent = requestGuard.begin();
    setIsGenerating(true);
    try {
      const result = await generateCollectionMessageAction({
        workspaceId,
        invoiceId,
        tone,
        ...(hasApprovedInputs && {
          approvedFinalNotice: {
            requestedPaymentDate: requestedPaymentDate || undefined,
            nextStep: nextStep || undefined,
            confirmed: true as const,
          },
        }),
      });

      if (!isCurrent()) return;
      if (!result.ok) {
        toast({
          title: "Arrexia AI",
          description: result.userMessage,
          variant: "destructive",
        });
        return;
      }

      setMessage(result.message);
    } catch {
      if (isCurrent()) {
        toast({
          title: "Arrexia AI",
          description: "Couldn't generate a draft. Please try again.",
          variant: "destructive",
        });
      }
    } finally {
      if (isCurrent()) setIsGenerating(false);
    }
  };

  const handleCopy = async () => {
    if (!message) return;

    try {
      await navigator.clipboard.writeText(message);
      toast({
        title: "Message copied",
        description: "The collection message was copied to your clipboard.",
      });
    } catch {
      toast({
        title: "Copy failed",
        description: "We couldn't copy the message. Please select and copy it manually.",
        variant: "destructive",
      });
    }
  };

  const handleUseWhatsApp = () => {
    if (!message || !hasWhatsAppPhone || preparingWhatsApp) return;
    const isCurrent = requestGuard.capture();
    startWhatsAppPreparation(async () => {
      const { status, url } = await prepareCollectionWhatsApp(workspaceId, invoiceId, clientPhone, clientCountry, message)
        .catch(() => ({ status: "unavailable" as const, url: null }));
      if (!isCurrent()) return;
      if (status !== "clear") {
        toast({ title: "WhatsApp", description: status === "held" ? collectionHoldMessage : collectionHoldUnavailableMessage, variant: "destructive" });
        return;
      }
      if (url) window.open(url, "_blank", "noopener,noreferrer");
    });
  };

  const triggerClassName =
    variant === "button"
      ? "inline-flex items-center gap-1.5 whitespace-nowrap rounded-md bg-violet-600 px-2.5 py-1.5 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-violet-700"
      : "inline-flex items-center gap-1.5 text-sm font-medium text-violet-600 hover:text-violet-800 hover:underline";

  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={triggerClassName}>
        <Sparkles className="h-3.5 w-3.5 shrink-0" />
        <span>AI Assist</span>
      </button>

      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="w-[calc(100vw-2rem)]! max-w-lg">
          <DialogHeader>
            <DialogTitle>AI Collection Assistant</DialogTitle>
            <DialogDescription>Powered by Arrexia AI</DialogDescription>
          </DialogHeader>

          <div className="space-y-4 p-6 pt-0">
            <div>
              <p className="mb-2 text-sm font-medium text-slate-700">Tone</p>
              <div className="flex flex-wrap gap-2">
                {COLLECTION_MESSAGE_TONES.map((option) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => {
                      if (option === tone) return;
                      clearApprovedInputs();
                      setTone(option);
                    }}
                    className={clsx(
                      "rounded-full px-3 py-1.5 text-xs font-medium transition-colors",
                      tone === option
                        ? "bg-violet-100 text-violet-800 ring-1 ring-inset ring-violet-300"
                        : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                    )}
                  >
                    {TONE_LABELS[option]}
                  </button>
                ))}
              </div>
            </div>

            {showApprovedInputs && (
              <fieldset className="space-y-2">
                <legend className="text-sm font-medium text-slate-700">Optional Final Notice instructions</legend>
                <p className="text-xs text-slate-600">These instructions apply only to this draft. Arrexia does not save them as an approval record.</p>
                <label className="block text-sm">
                  Requested payment date
                  <input
                    type="date"
                    value={requestedPaymentDate}
                    onChange={(event) => {
                      invalidateDraft();
                      setRequestedPaymentDate(event.currentTarget.value);
                    }}
                    className="block rounded-md border border-slate-300 p-1"
                  />
                  <span className="block text-xs text-slate-600">The contractual due date stays the same.</span>
                </label>
                <label className="block text-sm">
                  Approved next step
                  <select
                    value={nextStep}
                    onChange={(event) => {
                      invalidateDraft();
                      setNextStep(event.currentTarget.value === "manual_follow_up" ? "manual_follow_up" : "");
                    }}
                    className="block rounded-md border border-slate-300 p-1"
                  >
                    <option value="">None</option>
                    <option value="manual_follow_up">Manual follow-up</option>
                  </select>
                </label>
                {hasApprovedInputs && (
                  <label className="flex items-start gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={confirmed}
                      onChange={(event) => {
                        const checked = event.currentTarget.checked;
                        invalidateDraft();
                        setConfirmed(checked);
                      }}
                    />
                    I approve the selected instructions for this draft.
                  </label>
                )}
              </fieldset>
            )}

            {message ? (
              <textarea
                readOnly
                value={message}
                rows={12}
                className="w-full rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-800"
              />
            ) : (
              <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 px-4 py-8 text-center text-sm text-slate-500">
                Choose a tone and click Generate to create a collection message.
              </div>
            )}

            <div className="flex flex-wrap gap-2">
              {!message ? (
                <Button type="button" onClick={handleGenerate} disabled={isGenerating || (hasApprovedInputs && !confirmed)}>
                  {isGenerating ? (
                    <>
                      <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                      Generating...
                    </>
                  ) : (
                    "Generate"
                  )}
                </Button>
              ) : (
                <>
                  <Button type="button" variant="outline" onClick={handleGenerate} disabled={isGenerating || (hasApprovedInputs && !confirmed)}>
                    {isGenerating ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Regenerating...
                      </>
                    ) : (
                      "Regenerate"
                    )}
                  </Button>
                  <Button type="button" variant="outline" onClick={handleCopy} disabled={isGenerating}>
                    <Copy className="mr-2 h-4 w-4" />
                    Copy
                  </Button>
                  <Button
                    type="button"
                    onClick={handleUseWhatsApp}
                    disabled={!hasWhatsAppPhone || isGenerating || preparingWhatsApp}
                    className="bg-emerald-600 hover:bg-emerald-700"
                  >
                    <MessageCircle className="mr-2 h-4 w-4" />
                    Use in WhatsApp
                  </Button>
                </>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}
