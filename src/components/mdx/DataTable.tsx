/**
 * DataTable — TanStack Table wrapper for MDX.
 *
 * Agents produce:
 *   <DataTable
 *     data={[
 *       { model: "claude-opus-4-20250514", tokens: 1200, cost: 0.04 },
 *       { model: "gpt-4o", tokens: 980, cost: 0.03 },
 *     ]}
 *     title="Model Comparison"
 *   />
 *
 * Columns auto-detected from data keys. Optional `columns` prop for explicit control.
 */

import { useMemo } from "react";
import {
  useReactTable,
  getCoreRowModel,
  getSortedRowModel,
  flexRender,
  type ColumnDef,
  type SortingState,
} from "@tanstack/react-table";
import { useState } from "react";
import { ArrowUpDown, ArrowUp, ArrowDown } from "lucide-react";

interface ColumnSpec {
  key: string;
  label?: string;
  align?: "left" | "center" | "right";
}

interface DataTableProps {
  /** Row data */
  data?: Record<string, unknown>[];
  /** Optional column definitions. Auto-detected if omitted. */
  columns?: ColumnSpec[];
  /** Table title */
  title?: string;
  /** Enable sorting (default true) */
  sortable?: boolean;
  /** Striped rows (default true) */
  striped?: boolean;
}

function formatCell(value: unknown): string {
  if (value === null || value === undefined) return "—";
  if (typeof value === "number") {
    // Auto-format: if it looks like currency, show 2 decimals
    if (value !== 0 && Math.abs(value) < 1) return value.toFixed(4);
    if (Number.isInteger(value)) return value.toLocaleString();
    return value.toFixed(2);
  }
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return String(value);
}

function inferAlign(data: Record<string, unknown>[], key: string): "left" | "right" {
  const sample = data.find((row) => row[key] !== null && row[key] !== undefined);
  return sample && typeof sample[key] === "number" ? "right" : "left";
}

export function DataTable({
  data,
  columns: columnSpecs,
  title,
  sortable = true,
  striped = true,
}: DataTableProps) {
  const [sorting, setSorting] = useState<SortingState>([]);

  const columns = useMemo<ColumnDef<Record<string, unknown>>[]>(() => {
    if (!data || data.length === 0) return [];
    const keys = columnSpecs?.map((c) => c.key) ?? Object.keys(data[0]);
    return keys.map((key) => {
      const spec = columnSpecs?.find((c) => c.key === key);
      const align = spec?.align ?? inferAlign(data, key);
      return {
        accessorKey: key,
        header: () => (
          <span className={align === "right" ? "ml-auto" : ""}>
            {spec?.label ?? key.charAt(0).toUpperCase() + key.slice(1).replace(/([A-Z])/g, " $1")}
          </span>
        ),
        cell: ({ getValue }) => (
          <span className={align === "right" ? "tabular-nums" : ""}>
            {formatCell(getValue())}
          </span>
        ),
        meta: { align },
      };
    });
  }, [data, columnSpecs]);

  const table = useReactTable({
    data: data ?? [],
    columns,
    state: { sorting },
    onSortingChange: sortable ? setSorting : undefined,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: sortable ? getSortedRowModel() : undefined,
  });

  if (!data || data.length === 0) {
    return (
      <div className="flex items-center justify-center rounded border border-[var(--content-surface-border)] bg-[var(--content-surface)] p-6">
        <p className="text-xs text-[var(--content-fg-muted)]">
          No table data provided
        </p>
      </div>
    );
  }

  return (
    <div className="my-3 overflow-hidden rounded-lg border border-[var(--content-surface-border)]">
      {title && (
        <div className="border-b border-[var(--content-surface-border)] bg-[var(--content-surface)] px-4 py-2">
          <h4 className="text-sm font-medium text-[var(--content-fg)]">
            {title}
          </h4>
        </div>
      )}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            {table.getHeaderGroups().map((headerGroup) => (
              <tr
                key={headerGroup.id}
                className="border-b border-[var(--content-surface-border)] bg-[var(--content-surface)]"
              >
                {headerGroup.headers.map((header) => {
                  const align = (header.column.columnDef.meta as any)?.align ?? "left";
                  return (
                    <th
                      key={header.id}
                      className={`px-4 py-2 text-xs font-medium uppercase tracking-wide text-[var(--content-fg-muted)] ${
                        align === "right" ? "text-right" : "text-left"
                      } ${sortable ? "cursor-pointer select-none hover:text-[var(--content-fg-secondary)]" : ""}`}
                      onClick={
                        sortable
                          ? header.column.getToggleSortingHandler()
                          : undefined
                      }
                    >
                      <span className="inline-flex items-center gap-1">
                        {flexRender(
                          header.column.columnDef.header,
                          header.getContext(),
                        )}
                        {sortable && (
                          <span className="inline-flex w-3">
                            {header.column.getIsSorted() === "asc" ? (
                              <ArrowUp className="h-3 w-3" />
                            ) : header.column.getIsSorted() === "desc" ? (
                              <ArrowDown className="h-3 w-3" />
                            ) : (
                              <ArrowUpDown className="h-3 w-3 opacity-30" />
                            )}
                          </span>
                        )}
                      </span>
                    </th>
                  );
                })}
              </tr>
            ))}
          </thead>
          <tbody>
            {table.getRowModel().rows.map((row, rowIdx) => (
              <tr
                key={row.id}
                className={`border-b border-[var(--content-surface-border)] last:border-0 ${
                  striped && rowIdx % 2 === 1
                    ? "bg-[var(--content-surface)]/50"
                    : ""
                }`}
              >
                {row.getVisibleCells().map((cell) => {
                  const align = (cell.column.columnDef.meta as any)?.align ?? "left";
                  return (
                    <td
                      key={cell.id}
                      className={`px-4 py-2 text-[var(--content-fg)] ${
                        align === "right" ? "text-right" : "text-left"
                      }`}
                    >
                      {flexRender(
                        cell.column.columnDef.cell,
                        cell.getContext(),
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}
