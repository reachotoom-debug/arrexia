import type { LucideIcon } from "lucide-react";

interface KpiCardProps {
  label: string;
  value: React.ReactNode;
  valueTitle?: string;
  wrapValue?: boolean;
  supportingText: string;
  icon: LucideIcon;
  iconClassName: string;
  iconContainerClassName: string;
}

export function KpiCard({
  label,
  value,
  valueTitle,
  wrapValue = false,
  supportingText,
  icon: Icon,
  iconClassName,
  iconContainerClassName,
}: KpiCardProps) {
  return (
    <div className={`flex min-w-0 items-center gap-4 rounded-xl border border-slate-200 bg-white px-5 shadow-sm ${wrapValue ? "min-h-[7.5rem] py-4" : "h-[7.5rem]"}`}>
      <div
        className={`flex h-[52px] w-[52px] shrink-0 items-center justify-center rounded-full ${iconContainerClassName}`}
        aria-hidden="true"
      >
        <Icon className={`h-6 w-6 ${iconClassName}`} />
      </div>
      <div className="min-w-0">
        <p className="text-sm font-semibold text-slate-600">{label}</p>
        <p title={valueTitle} className={`${wrapValue ? "whitespace-normal [overflow-wrap:anywhere]" : "truncate"} text-xl font-bold text-slate-900 sm:text-2xl`}>{value}</p>
        <p className="text-xs text-slate-500">{supportingText}</p>
      </div>
    </div>
  );
}
