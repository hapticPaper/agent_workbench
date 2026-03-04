/**
 * Callout — styled alert boxes for MDX.
 *
 * Agents produce:
 *   <Callout type="info">This is important context.</Callout>
 *   <Callout type="warning">Be careful with this approach.</Callout>
 *   <Callout type="error">This failed validation.</Callout>
 *   <Callout type="success">All checks passed.</Callout>
 */

import { Info, AlertTriangle, XCircle, CheckCircle2 } from "lucide-react";

interface CalloutProps {
  type?: "info" | "warning" | "error" | "success";
  title?: string;
  children?: React.ReactNode;
}

const config = {
  info: {
    icon: Info,
    border: "border-[var(--color-accent)]/30",
    bg: "bg-[var(--color-accent)]/5",
    iconColor: "text-[var(--color-accent)]",
    titleColor: "text-[var(--color-accent)]",
  },
  warning: {
    icon: AlertTriangle,
    border: "border-[var(--color-warning)]/30",
    bg: "bg-[var(--color-warning)]/5",
    iconColor: "text-[var(--color-warning)]",
    titleColor: "text-[var(--color-warning)]",
  },
  error: {
    icon: XCircle,
    border: "border-[var(--color-error)]/30",
    bg: "bg-[var(--color-error)]/5",
    iconColor: "text-[var(--color-error)]",
    titleColor: "text-[var(--color-error)]",
  },
  success: {
    icon: CheckCircle2,
    border: "border-[var(--color-success)]/30",
    bg: "bg-[var(--color-success)]/5",
    iconColor: "text-[var(--color-success)]",
    titleColor: "text-[var(--color-success)]",
  },
};

export function Callout({ type = "info", title, children }: CalloutProps) {
  const { icon: Icon, border, bg, iconColor, titleColor } = config[type];

  return (
    <div
      className={`my-3 flex items-start gap-3 rounded-lg border ${border} ${bg} p-4`}
    >
      <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${iconColor}`} />
      <div className="min-w-0 flex-1">
        {title && (
          <p className={`mb-1 text-sm font-medium ${titleColor}`}>{title}</p>
        )}
        <div className="text-sm text-[var(--color-text-primary)] [&>p]:m-0">
          {children}
        </div>
      </div>
    </div>
  );
}
