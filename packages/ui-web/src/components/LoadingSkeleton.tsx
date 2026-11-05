export interface LoadingSkeletonProps {
  /** Translated text announced to screen readers, e.g. "Loading…". */
  label: string;
  lines?: number;
  variant?: "text" | "card";
}

export function LoadingSkeleton({ label, lines = 3, variant = "text" }: LoadingSkeletonProps) {
  return (
    <div className={`bp-skeleton bp-skeleton--${variant}`} role="status" aria-live="polite">
      <span className="bp-visually-hidden">{label}</span>
      {variant === "card" ? <div className="bp-skeleton__block" aria-hidden="true" /> : null}
      {Array.from({ length: lines }, (_, i) => (
        <div key={i} className="bp-skeleton__line" aria-hidden="true" style={{ width: `${100 - i * 15}%` }} />
      ))}
    </div>
  );
}
