/**
 * Callout — styled alert boxes for MDX.
 *
 * Block variant (default): full-width panel.
 *   <Callout type="info" title="Heads up">Body copy.</Callout>
 *
 * Tooltip variant: inline icon trigger with a hover/focus popover.
 *   <Callout type="info" variant="tooltip" label="PII">Explains PII.</Callout>
 *
 *   - `label`: optional text shown next to the icon trigger.
 *   - Popover appears on mouseenter + focus, dismisses on mouseleave + blur.
 *   - Popover is absolutely positioned, max-width 20rem, so it behaves
 *     like a toaster rather than a block element.
 */

import { useState, useRef, useEffect } from "react";
import { Info, AlertTriangle, XCircle, CheckCircle2 } from "lucide-react";

type CalloutType = "info" | "warning" | "error" | "success";
type CalloutVariant = "block" | "tooltip";

interface CalloutProps {
  type?: CalloutType;
  variant?: CalloutVariant;
  title?: string;
  label?: string;
  children?: React.ReactNode;
}

const config: Record<CalloutType, {
  icon: typeof Info;
  border: string;
  bg: string;
  iconColor: string;
  titleColor: string;
}> = {
  info: {
    icon: Info,
    border: "border-[var(--content-accent)]/30",
    bg: "bg-[var(--content-accent)]/5",
    iconColor: "text-[var(--content-accent)]",
    titleColor: "text-[var(--content-accent)]",
  },
  warning: {
    icon: AlertTriangle,
    border: "border-[var(--content-warning)]/30",
    bg: "bg-[var(--content-warning)]/5",
    iconColor: "text-[var(--content-warning)]",
    titleColor: "text-[var(--content-warning)]",
  },
  error: {
    icon: XCircle,
    border: "border-[var(--content-error)]/30",
    bg: "bg-[var(--content-error)]/5",
    iconColor: "text-[var(--content-error)]",
    titleColor: "text-[var(--content-error)]",
  },
  success: {
    icon: CheckCircle2,
    border: "border-[var(--content-success)]/30",
    bg: "bg-[var(--content-success)]/5",
    iconColor: "text-[var(--content-success)]",
    titleColor: "text-[var(--content-success)]",
  },
};

export function Callout({
  type = "info",
  variant = "block",
  title,
  label,
  children,
}: CalloutProps) {
  if (variant === "tooltip") {
    return (
      <CalloutTooltip type={type} title={title} label={label}>
        {children}
      </CalloutTooltip>
    );
  }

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
        <div className="text-sm text-[var(--content-fg)] [&>p]:m-0">
          {children}
        </div>
      </div>
    </div>
  );
}

function CalloutTooltip({
  type,
  title,
  label,
  children,
}: {
  type: CalloutType;
  title?: string;
  label?: string;
  children?: React.ReactNode;
}) {
  const { icon: Icon, border, bg, iconColor, titleColor } = config[type];
  const [open, setOpen] = useState(false);
  const [placement, setPlacement] = useState<"top" | "bottom">("top");
  const triggerRef = useRef<HTMLSpanElement | null>(null);

  useEffect(() => {
    if (!open || !triggerRef.current) return;
    const rect = triggerRef.current.getBoundingClientRect();
    setPlacement(rect.top < 200 ? "bottom" : "top");
  }, [open]);

  return (
    <span
      ref={triggerRef}
      className="relative inline-flex items-center gap-1 align-baseline"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen((v) => !v)}
        className={`inline-flex cursor-help items-center gap-1 rounded border border-dashed ${border.replace("/30", "/40")} px-1 py-0 text-xs ${iconColor} hover:bg-[var(--content-surface-hover)]`}
        aria-expanded={open}
        aria-label={title ?? label ?? "More info"}
      >
        <Icon className={`h-3 w-3 ${iconColor}`} />
        {label && <span className="text-[var(--content-fg)]">{label}</span>}
      </button>
      {open && (
        <span
          role="tooltip"
          className={`absolute left-0 z-50 w-80 rounded-lg border ${border} ${bg} p-3 text-sm text-[var(--content-fg)] shadow-lg backdrop-blur ${
            placement === "top" ? "bottom-full mb-2" : "top-full mt-2"
          }`}
          style={{
            backgroundColor: "color-mix(in srgb, var(--content-surface) 92%, transparent)",
          }}
        >
          {title && (
            <span className={`mb-1 block text-xs font-medium ${titleColor}`}>
              {title}
            </span>
          )}
          <span className="block [&>p]:m-0 [&>p+p]:mt-2">{children}</span>
        </span>
      )}
    </span>
  );
}
