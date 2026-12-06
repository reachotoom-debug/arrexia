"use client";

import Link from "next/link";
import { WhatsAppCollectionLink } from "@/components/collections/WhatsAppCollectionLink";
import { AiCollectionAssistDialog } from "@/components/collections/AiCollectionAssistDialog";
import { SendReminderButton } from "../../reminders/_components/send-reminder-button";
import type { CollectionActionExecution } from "@/lib/actions/resolveCollectionActionExecution";

type CollectionActionCellProps = {
  workspaceId: string;
  canApproveFinalNotice?: boolean;
  invoiceId: string;
  invoiceNumber: string | null;
  clientName: string | null;
  clientPhone: string | null;
  clientCountry: string | null;
  businessName: string;
  outstanding: number;
  currency: string | null;
  dueDate: string | null;
  daysOverdue: number;
  evaluationDate: string;
  execution: CollectionActionExecution;
};

const actionGrid = "grid grid-cols-[repeat(2,max-content)] items-start gap-x-2 gap-y-1 @min-[17rem]:grid-cols-[repeat(4,max-content)]";

export function CollectionActionCell({
  workspaceId,
  canApproveFinalNotice,
  invoiceId,
  invoiceNumber,
  clientName,
  clientPhone,
  clientCountry,
  businessName,
  outstanding,
  currency,
  dueDate,
  daysOverdue,
  evaluationDate,
  execution,
}: CollectionActionCellProps) {
  const viewLink = (
    <Link
      href={`/${workspaceId}/invoices/${invoiceId}`}
      className="text-sm font-medium text-slate-600 hover:text-slate-900 hover:underline"
    >
      View
    </Link>
  );

  const whatsAppLink = (
    <WhatsAppCollectionLink
      workspaceId={workspaceId}
      invoiceId={invoiceId}
      phone={clientPhone}
      clientCountry={clientCountry}
      clientName={clientName}
      businessName={businessName}
      invoiceNumber={invoiceNumber}
      outstanding={outstanding}
      currency={currency}
      dueDate={dueDate}
      daysOverdue={daysOverdue}
      evaluationDate={evaluationDate}
      variant="link"
      showDisabledReason
      disabledReasonLayout="action-grid"
    />
  );

  const aiAssist = (
    <AiCollectionAssistDialog
      workspaceId={workspaceId}
      canApproveFinalNotice={canApproveFinalNotice}
      invoiceId={invoiceId}
      clientPhone={clientPhone}
      clientCountry={clientCountry}
      variant="link"
    />
  );

  if (execution.mode === "view_only") {
    return (
      <div className="@container">
        <div className={actionGrid}>
          {whatsAppLink}
          {aiAssist}
          <Link
            href={`/${workspaceId}/invoices/${invoiceId}`}
            className="text-sm font-medium text-blue-600 hover:underline"
          >
            View invoice
          </Link>
          <p className="order-last col-span-full text-xs text-slate-600">No usable email for this action.</p>
        </div>
      </div>
    );
  }

  const sendProps =
    execution.mode === "rule_bound"
      ? {
          ruleId: execution.ruleId,
          templateId: execution.templateId,
          scheduledDate: execution.scheduledDate,
        }
      : {
          ruleId: null,
          templateId: null,
          scheduledDate: null,
        };

  return (
    <div className="@container">
      <div className={actionGrid}>
        <div className="inline-flex items-start gap-1">
          <SendReminderButton
            workspaceId={workspaceId}
            invoiceId={invoiceId}
            invoiceNumber={invoiceNumber}
            clientName={clientName}
            clientEmail={execution.clientEmail}
            showDisabledReason
            {...sendProps}
          />
          <span className="text-sm font-medium text-slate-800">Email</span>
        </div>
        {whatsAppLink}
        {aiAssist}
        {viewLink}
      </div>
    </div>
  );
}
