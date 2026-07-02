/**
 * AgentChart — Recharts wrapper for MDX.
 *
 * Agents produce:
 *   <AgentChart type="bar" data={[{name:"A", value:10}, ...]} />
 *   <AgentChart type="line" xKey="month" series={["revenue","cost"]} data={[...]} />
 *   <AgentChart type="pie" data={[{name:"Slice", value:30}, ...]} />
 *   <AgentChart type="area" xKey="date" series={["users"]} data={[...]} />
 */

import { useMemo } from "react";
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  LineChart,
  Line,
  AreaChart,
  Area,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
} from "recharts";
import { useTheme } from "../../lib/theme/themeContext";

/**
 * Read --content-* CSS variables for the active content mode. Recharts
 * sets SVG attributes (fill/stroke) directly, which don't resolve CSS
 * vars — so we look up concrete hex values at render time.
 */
function readContentColors(): {
  fg: string;
  fgMuted: string;
  surface: string;
  rule: string;
  palette: string[];
} {
  const cs = getComputedStyle(document.documentElement);
  const get = (name: string) => cs.getPropertyValue(name).trim();
  const palette = [1, 2, 3, 4, 5, 6, 7, 8]
    .map((i) => get(`--content-chart-${i}`))
    .filter(Boolean);
  return {
    fg: get("--content-fg") || "#1f2328",
    fgMuted: get("--content-fg-muted") || "#6e7781",
    surface: get("--content-surface") || "#f6f8fa",
    rule: get("--content-rule") || "#d0d7de",
    palette: palette.length > 0 ? palette : ["#0969da"],
  };
}

interface AgentChartProps {
  /** Chart type */
  type?: "bar" | "line" | "area" | "pie";
  /** Data array — each item is an object with string keys */
  data?: Record<string, unknown>[];
  /** X-axis key. Defaults to "name" */
  xKey?: string;
  /** Series keys to plot. Auto-detected from data if omitted. */
  series?: string[];
  /** Chart title */
  title?: string;
  /** Height in pixels */
  height?: number;
}

function detectSeries(
  data: Record<string, unknown>[],
  xKey: string,
): string[] {
  if (!data[0]) return [];
  return Object.keys(data[0]).filter(
    (k) => k !== xKey && typeof data[0][k] === "number",
  );
}

export function AgentChart({
  type = "bar",
  data,
  xKey = "name",
  series,
  title,
  height = 300,
}: AgentChartProps) {
  const { contentMode } = useTheme();
  const colors = useMemo(
    () => readContentColors(),
    // Re-read whenever the content mode flips (.content-dark toggle on :root).
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [contentMode],
  );

  const resolvedSeries = useMemo(
    () => series ?? detectSeries(data ?? [], xKey),
    [series, data, xKey],
  );

  if (!data || data.length === 0) {
    return (
      <div className="flex items-center justify-center rounded border border-[var(--content-surface-border)] bg-[var(--content-surface)] p-6">
        <p className="text-xs text-[var(--content-fg-muted)]">
          No chart data provided
        </p>
      </div>
    );
  }

  const palette = colors.palette;
  const commonAxisProps = {
    tick: { fill: colors.fgMuted, fontSize: 11 },
    axisLine: { stroke: colors.rule },
    tickLine: { stroke: colors.rule },
  };

  const tooltipStyle = {
    contentStyle: {
      background: colors.surface,
      border: `1px solid ${colors.rule}`,
      borderRadius: 6,
      fontSize: 12,
      color: colors.fg,
    },
    labelStyle: { color: colors.fg },
    itemStyle: { color: colors.fgMuted },
  };

  return (
    <div className="my-3 rounded-lg border border-[var(--content-surface-border)] bg-[var(--content-surface)] p-4">
      {title && (
        <h4 className="mb-3 text-sm font-medium text-[var(--content-fg)]">
          {title}
        </h4>
      )}
      <ResponsiveContainer width="100%" height={height}>
        {type === "pie" ? (
          <PieChart>
            <Pie
              data={data}
              dataKey={resolvedSeries[0] || "value"}
              nameKey={xKey}
              cx="50%"
              cy="50%"
              outerRadius={height / 3}
              label={({ name, percent }) =>
                `${name} ${((percent ?? 0) * 100).toFixed(0)}%`
              }
              labelLine={{ stroke: colors.fgMuted }}
            >
              {data.map((_, i) => (
                <Cell key={i} fill={palette[i % palette.length]} />
              ))}
            </Pie>
            <Tooltip {...tooltipStyle} />
            <Legend
              wrapperStyle={{ fontSize: 11, color: colors.fgMuted }}
            />
          </PieChart>
        ) : type === "line" ? (
          <LineChart data={data}>
            <CartesianGrid stroke={colors.rule} strokeDasharray="3 3" />
            <XAxis dataKey={xKey} {...commonAxisProps} />
            <YAxis {...commonAxisProps} />
            <Tooltip {...tooltipStyle} />
            {resolvedSeries.length > 1 && (
              <Legend wrapperStyle={{ fontSize: 11, color: colors.fgMuted }} />
            )}
            {resolvedSeries.map((key, i) => (
              <Line
                key={key}
                type="monotone"
                dataKey={key}
                stroke={palette[i % palette.length]}
                strokeWidth={2}
                dot={{ r: 3, fill: palette[i % palette.length] }}
                activeDot={{ r: 5 }}
              />
            ))}
          </LineChart>
        ) : type === "area" ? (
          <AreaChart data={data}>
            <CartesianGrid stroke={colors.rule} strokeDasharray="3 3" />
            <XAxis dataKey={xKey} {...commonAxisProps} />
            <YAxis {...commonAxisProps} />
            <Tooltip {...tooltipStyle} />
            {resolvedSeries.length > 1 && (
              <Legend wrapperStyle={{ fontSize: 11, color: colors.fgMuted }} />
            )}
            {resolvedSeries.map((key, i) => (
              <Area
                key={key}
                type="monotone"
                dataKey={key}
                stroke={palette[i % palette.length]}
                fill={palette[i % palette.length]}
                fillOpacity={0.15}
                strokeWidth={2}
              />
            ))}
          </AreaChart>
        ) : (
          <BarChart data={data}>
            <CartesianGrid stroke={colors.rule} strokeDasharray="3 3" />
            <XAxis dataKey={xKey} {...commonAxisProps} />
            <YAxis {...commonAxisProps} />
            <Tooltip {...tooltipStyle} />
            {resolvedSeries.length > 1 && (
              <Legend wrapperStyle={{ fontSize: 11, color: colors.fgMuted }} />
            )}
            {resolvedSeries.map((key, i) => (
              <Bar
                key={key}
                dataKey={key}
                fill={palette[i % palette.length]}
                radius={[4, 4, 0, 0]}
              />
            ))}
          </BarChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}
