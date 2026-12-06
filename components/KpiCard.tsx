import type { LucideIcon } from "lucide-react";

interface KpiCardProps {
  label: string;
  value: React.ReactNode;
  valueLines?: string[];
  valueTitle?: string;
  wrapValue?: boolean;
  supportingText: string;
  definition?: string;
  compact?: boolean;
  icon: LucideIcon;
  iconClassName: string;
  iconContainerClassName: string;
}

export function KpiCard({
  label,
  value,
  valueLines,
  valueTitle,
  wrapValue = false,
  supportingText,
  definition,
  compact = false,
  icon: Icon,
  iconClassName,
  iconContainerClassName,
}: KpiCardProps) {
  return (
    <div className={`min-w-0 rounded-xl border border-slate-200 bg-white shadow-sm ${compact
      ? "grid h-full min-h-28 grid-cols-[auto_minmax(0,1fr)] content-start items-center gap-x-2 gap-y-1 p-3 sm:row-span-4 sm:grid-rows-subgrid"
      : `flex items-center gap-4 px-5 ${wrapValue ? "min-h-[7.5rem] py-4" : "h-[7.5rem]"}`}`}>
      <div
        className={`flex shrink-0 items-center justify-center rounded-full ${compact ? "size-7" : "size-[52px]"} ${iconContainerClassName}`}
        aria-hidden="true"
      >
        <Icon className={`${compact ? "size-4" : "size-6"} ${iconClassName}`} />
      </div>
      <div className={compact ? "contents" : "min-w-0"}>
        <p className="text-sm font-semibold text-slate-600">{label}</p>
        <p title={valueTitle} className={`${wrapValue ? "whitespace-normal [overflow-wrap:anywhere]" : "truncate"} text-xl font-bold text-slate-900 ${compact ? "col-span-2 self-start tabular-nums" : "sm:text-2xl"}`}>
          {valueLines?.map((line, index) => <span key={`${index}-${line}`} className="block">{line}</span>) ?? value}
        </p>
        <p className={`text-xs text-slate-500 ${compact ? "col-span-2 self-start" : ""}`}>{supportingText}</p>
        {definition && (
          <details className={`mt-1 text-xs leading-snug text-slate-600 ${compact ? "col-span-2" : ""}`}>
            <summary className="w-fit cursor-pointer font-medium text-blue-700 focus-visible:outline-2 focus-visible:outline-offset-2">
              How it’s counted
            </summary>
            <p className="mt-1">{definition}</p>
          </details>
        )}
      </div>
    </div>
  );
}
