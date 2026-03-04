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

const PALETTE = [
  "#6366f1", // indigo (accent)
  "#22c55e", // green
  "#f59e0b", // amber
  "#ef4444", // red
  "#06b6d4", // cyan
  "#ec4899", // pink
  "#8b5cf6", // violet
  "#14b8a6", // teal
];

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
  const resolvedSeries = useMemo(
    () => series ?? detectSeries(data ?? [], xKey),
    [series, data, xKey],
  );

  if (!data || data.length === 0) {
    return (
      <div className="flex items-center justify-center rounded border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-6">
        <p className="text-xs text-[var(--color-text-muted)]">
          No chart data provided
        </p>
      </div>
    );
  }

  const commonAxisProps = {
    tick: { fill: "#606078", fontSize: 11 },
    axisLine: { stroke: "#2a2a45" },
    tickLine: { stroke: "#2a2a45" },
  };

  const tooltipStyle = {
    contentStyle: {
      background: "#161625",
      border: "1px solid #2a2a45",
      borderRadius: 6,
      fontSize: 12,
    },
    labelStyle: { color: "#e8e8f0" },
    itemStyle: { color: "#9090a8" },
  };

  return (
    <div className="my-3 rounded-lg border border-[var(--color-border)] bg-[var(--color-bg-secondary)] p-4">
      {title && (
        <h4 className="mb-3 text-sm font-medium text-[var(--color-text-primary)]">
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
                `${name} ${(percent * 100).toFixed(0)}%`
              }
              labelLine={{ stroke: "#606078" }}
            >
              {data.map((_, i) => (
                <Cell key={i} fill={PALETTE[i % PALETTE.length]} />
              ))}
            </Pie>
            <Tooltip {...tooltipStyle} />
            <Legend
              wrapperStyle={{ fontSize: 11, color: "#9090a8" }}
            />
          </PieChart>
        ) : type === "line" ? (
          <LineChart data={data}>
            <CartesianGrid stroke="#2a2a45" strokeDasharray="3 3" />
            <XAxis dataKey={xKey} {...commonAxisProps} />
            <YAxis {...commonAxisProps} />
            <Tooltip {...tooltipStyle} />
            {resolvedSeries.length > 1 && (
              <Legend wrapperStyle={{ fontSize: 11, color: "#9090a8" }} />
            )}
            {resolvedSeries.map((key, i) => (
              <Line
                key={key}
                type="monotone"
                dataKey={key}
                stroke={PALETTE[i % PALETTE.length]}
                strokeWidth={2}
                dot={{ r: 3, fill: PALETTE[i % PALETTE.length] }}
                activeDot={{ r: 5 }}
              />
            ))}
          </LineChart>
        ) : type === "area" ? (
          <AreaChart data={data}>
            <CartesianGrid stroke="#2a2a45" strokeDasharray="3 3" />
            <XAxis dataKey={xKey} {...commonAxisProps} />
            <YAxis {...commonAxisProps} />
            <Tooltip {...tooltipStyle} />
            {resolvedSeries.length > 1 && (
              <Legend wrapperStyle={{ fontSize: 11, color: "#9090a8" }} />
            )}
            {resolvedSeries.map((key, i) => (
              <Area
                key={key}
                type="monotone"
                dataKey={key}
                stroke={PALETTE[i % PALETTE.length]}
                fill={PALETTE[i % PALETTE.length]}
                fillOpacity={0.15}
                strokeWidth={2}
              />
            ))}
          </AreaChart>
        ) : (
          <BarChart data={data}>
            <CartesianGrid stroke="#2a2a45" strokeDasharray="3 3" />
            <XAxis dataKey={xKey} {...commonAxisProps} />
            <YAxis {...commonAxisProps} />
            <Tooltip {...tooltipStyle} />
            {resolvedSeries.length > 1 && (
              <Legend wrapperStyle={{ fontSize: 11, color: "#9090a8" }} />
            )}
            {resolvedSeries.map((key, i) => (
              <Bar
                key={key}
                dataKey={key}
                fill={PALETTE[i % PALETTE.length]}
                radius={[4, 4, 0, 0]}
              />
            ))}
          </BarChart>
        )}
      </ResponsiveContainer>
    </div>
  );
}
