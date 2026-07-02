/**
 * Card — generic bordered container for MDX.
 *
 *   <Card title="Summary" description="Last 24 hours">
 *     ...content...
 *   </Card>
 */

interface CardProps {
  title?: string;
  description?: string;
  children?: React.ReactNode;
}

export function Card({ title, description, children }: CardProps) {
  const hasHeader = Boolean(title || description);
  return (
    <div className="my-3 rounded-lg border border-[var(--content-surface-border)] bg-[var(--content-surface)] p-4">
      {hasHeader && (
        <div className={children ? "mb-3" : ""}>
          {title && (
            <h3 className="text-sm font-semibold text-[var(--content-fg)]">
              {title}
            </h3>
          )}
          {description && (
            <p className="mt-0.5 text-xs text-[var(--content-fg-muted)]">
              {description}
            </p>
          )}
        </div>
      )}
      <div className="text-sm text-[var(--content-fg)] [&>p]:m-0 [&>p+p]:mt-2">
        {children}
      </div>
    </div>
  );
}
