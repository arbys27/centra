export default function LoadingIndicator({
  label = "Loading",
  compact = false
}: {
  label?: string;
  compact?: boolean;
}) {
  return (
    <div className={`loading-indicator${compact ? " loading-indicator-compact" : ""}`} role="status" aria-live="polite">
      <span className="loading-spinner" aria-hidden="true" />
      <span>{label}</span>
    </div>
  );
}
