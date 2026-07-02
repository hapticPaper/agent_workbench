/**
 * MetricCard — KPI display widget for MDX.
 *
 * Agents produce:
 *   <MetricCard label="Total Tokens" value={12450} />
 *   <MetricCard label="Cost" value="$0.42" trend="+12%" trendDirection="up" />
 *
 * Grid layout:
 *   <MetricGrid>
 *     <MetricCard label="Latency" value="230ms" />
 *     <MetricCard label="Throughput" value="1.2k req/s" />
 *     <MetricCard label="Error Rate" value="0.3%" trend="-0.1%" trendDirection="down" />
 *   </MetricGrid>
 */

import { TrendingUp, TrendingDown } from "lucide-react";

interface MetricCardProps {
  label: string;
  value: string | number;
  trend?: string;
  trendDirection?: "up" | "down";
  description?: string;
}

export function MetricCard({
  label,
  value,
  trend,
  trendDirection,
  description,
}: MetricCardProps) {
  const formattedValue =
    typeof value === "number"
      ? Number.isInteger(value)
        ? value.toLocaleString()
        : value.toFixed(2)
      : value;

  return (
    <div className="rounded-lg border border-[var(--content-surface-border)] bg-[var(--content-surface)] p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-[var(--content-fg-muted)]">
        {label}
      </p>
      <div className="mt-1 flex items-baseline gap-2">
        <span className="text-2xl font-semibold tabular-nums text-[var(--content-fg)]">
          {formattedValue}
        </span>
        {trend && (
          <span
            className={`flex items-center gap-0.5 text-xs font-medium ${
              trendDirection === "up"
                ? "text-[var(--content-success)]"
                : trendDirection === "down"
                  ? "text-[var(--content-error)]"
                  : "text-[var(--content-fg-muted)]"
            }`}
          >
            {trendDirection === "up" && <TrendingUp className="h-3 w-3" />}
            {trendDirection === "down" && <TrendingDown className="h-3 w-3" />}
            {trend}
          </span>
        )}
      </div>
      {description && (
        <p className="mt-1 text-xs text-[var(--content-fg-muted)]">
          {description}
        </p>
      )}
    </div>
  );
}

interface MetricGridProps {
  children?: React.ReactNode;
  columns?: 2 | 3 | 4;
}

export function MetricGrid({ children, columns = 3 }: MetricGridProps) {
  const gridCols =
    columns === 2
      ? "grid-cols-2"
      : columns === 4
        ? "grid-cols-4"
        : "grid-cols-3";

  return (
    <div className={`my-3 grid gap-3 ${gridCols}`}>
      {children}
    </div>
  );
}
