"use client";

import { formatCurrency } from "@/lib/format/currency";
import { KPI } from "./KPI";
import { AlertTriangle, Calendar, TrendingUp, Wallet } from "lucide-react";
import type { DashboardSummaryPremium } from "./PremiumKpiRow";

interface DashboardKpiRowProps {
  summary: DashboardSummaryPremium | null;
  currency?: string;
  /** If true, show 5th card: Payments received (last 30 days) */
  showPaymentsLast30Days?: boolean;
}

export function DashboardKpiRow({
  summary,
  currency,
  showPaymentsLast30Days = true,
}: DashboardKpiRowProps) {
  if (!summary) return null;

  const { totals, dueToDateCollection, defaultCurrency: workspaceCurrency } = summary;
  const currencyCode = currency ?? workspaceCurrency ?? "USD";
  const collectionRate =
    totals.totalInvoiced > 0
      ? (totals.totalCollected / totals.totalInvoiced) * 100
      : null;
  const dueToDateRate = dueToDateCollection.issued > 0
    ? (dueToDateCollection.paid / dueToDateCollection.issued) * 100
    : null;
  const avgPaymentTermsDays = totals.avgPaymentTermsDays ?? null;
  const avgDaysToPay = totals.avgDaysToPay ?? null;

  const fmt = (amount: number) =>
    formatCurrency(amount, { currency: currencyCode, fallbackCurrency: "USD" });

  return (
    <div className="grid grid-cols-[repeat(auto-fit,minmax(14rem,1fr))] gap-4">
      <KPI
        title="Age/Amount Review Exposure"
        value={fmt(totals.highRiskExposure)}
        subtext="Overdue ≥60 days or ≥5,000 in invoice currency"
        intent="danger"
        icon={AlertTriangle}
      />
      <KPI
        title="Overdue Outstanding"
        value={fmt(totals.overdueAmount)}
        subtext="Includes all overdue invoices"
        intent="danger"
        icon={AlertTriangle}
      />
      <KPI
        title="Lifetime Collection Rate"
        value={
          collectionRate !== null ? `${collectionRate.toFixed(1)}%` : "—"
        }
        subtext="Paid / issued invoice value · excludes drafts/voids"
        intent={collectionRate !== null && collectionRate >= 85 ? "success" : "default"}
        icon={TrendingUp}
      />
      <KPI
        title="Due-to-date collection rate"
        value={dueToDateRate === null ? "Unavailable" : `${dueToDateRate.toFixed(1)}%`}
        subtext={`${fmt(dueToDateCollection.paid)} paid ÷ ${fmt(dueToDateCollection.issued)} issued · ${currencyCode} invoices due through ${dueToDateCollection.businessDate} · excludes drafts/voids`}
        icon={TrendingUp}
      />
      <KPI
        title="Avg Payment Terms"
        value={
          avgPaymentTermsDays !== null ? `${avgPaymentTermsDays} days` : "—"
        }
        subtext="Issue to due · paid invoices · 3 months"
        icon={Calendar}
      />
      <KPI
        title="Avg Days to Pay"
        value={avgDaysToPay !== null ? `${avgDaysToPay} days` : "—"}
        subtext="Issue to recorded full payment · settled in last 90 days"
        icon={Calendar}
      />
      {showPaymentsLast30Days && (() => {
        const amount = totals.paymentsLast30Days ?? 0;
        return (
          <KPI
            title="Collected (Last 30 Days)"
            value={fmt(amount)}
            subtext="Payments received · workspace calendar"
            intent="success"
            icon={Wallet}
          />
        );
      })()}
    </div>
  );
}
