"use client";

import { useState, useEffect } from "react";
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { CHART_COLORS, formatCurrencyAxis, ChartTooltip } from "@/app/[workspaceId]/dashboard/_components/chart-utils";
import { ChartEmptyState } from "@/app/[workspaceId]/dashboard/_components/ChartEmptyState";

interface StatusFunnelChartProps {
  data?: Array<{ status: string; count: number; amount: number }>;
  workspaceId?: string;
  currency?: string;
}

export function StatusFunnelChart({
  data = [],
  workspaceId,
  currency = "USD",
}: StatusFunnelChartProps) {
  const [mounted, setMounted] = useState(false);
  const [mode, setMode] = useState<"count" | "amount">("count");

  useEffect(() => {
    setMounted(true);
  }, []);

  const hasData = data.length > 0 && data.some((d) => d.count > 0 || d.amount > 0);
  const showValues = mode === "amount";

  const chartData = data.map((item) => {
    const status = item.status?.trim() || "Draft";
    return {
      status: status.charAt(0).toUpperCase() + status.slice(1),
      count: item.count ?? 0,
      amount: item.amount ?? 0,
    };
  });

  if (!mounted) {
    return (
      <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
        <div className="mb-4">
          <h3 className="text-sm font-medium text-slate-900">Invoices by status</h3>
          <p className="text-xs text-muted-foreground mt-1">
            Counts and full invoice values by status
          </p>
        </div>
        <div className="min-h-[260px]" />
      </div>
    );
  }

  return (
    <div className="min-w-0 rounded-xl border border-slate-200 bg-white p-4 shadow-sm sm:p-6">
      <div className="mb-4">
        <h3 className="text-sm font-medium text-slate-900">Invoices by status</h3>
        <p className="text-xs text-muted-foreground mt-1">
          {showValues ? `Full invoice values in ${currency}, before subtracting payments.` : `Invoice counts for ${currency}.`}
        </p>
      </div>

      {!hasData ? (
        <ChartEmptyState
          title="No invoices by status yet"
          description="Create invoices to see how much value sits in Draft, Sent, Paid, and Overdue states."
          href={workspaceId ? `/${workspaceId}/invoices/new` : undefined}
          actionLabel={workspaceId ? "Create invoice" : undefined}
        />
      ) : (
        <>
          <div role="group" aria-label="Invoice status measure" className="mb-3 flex flex-wrap gap-2">
            {(["count", "amount"] as const).map(option => (
              <button
                key={option}
                type="button"
                aria-pressed={mode === option}
                onClick={() => setMode(option)}
                className="rounded-md border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 aria-pressed:border-blue-700 aria-pressed:bg-blue-50 aria-pressed:text-blue-800"
              >
                {option === "count" ? "Invoice count" : "Full invoice value"}
              </button>
            ))}
          </div>
          <div className="h-[260px]">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={chartData}
                margin={{ top: 10, right: 8, left: 0, bottom: 8 }}
              >
                <CartesianGrid
                  strokeDasharray="3 3"
                  stroke="#e5e7eb"
                  opacity={0.5}
                />
                <XAxis
                  dataKey="status"
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 12, fill: "#64748b" }}
                  angle={-45}
                  textAnchor="end"
                  height={60}
                  tickMargin={8}
                />
                <YAxis
                  tickLine={false}
                  axisLine={false}
                  tick={{ fontSize: 12, fill: "#64748b" }}
                  allowDecimals={showValues}
                  tickFormatter={(value: number) => showValues ? formatCurrencyAxis(value, currency) : value.toLocaleString()}
                  tickMargin={8}
                  width={showValues ? 70 : 44}
                />
                <Tooltip content={<ChartTooltip currency={currency} />} />
                <Bar
                  dataKey={mode}
                  fill={showValues ? CHART_COLORS.amount : CHART_COLORS.count}
                  radius={[4, 4, 0, 0]}
                  name={showValues ? "Full invoice value" : "Invoice count"}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </>
      )}
    </div>
  );
}
