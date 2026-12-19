"use client";

export default function SavePostButton({
  saved,
  pending = false,
  loading = false,
  enabled = true,
  error = "",
  onToggle,
  compact = false
}) {
  if (!enabled) return null;

  const known = typeof saved === "boolean";

  if (!known && !loading && !error) {
    return null;
  }

  const disabled =
    pending ||
    loading ||
    !known ||
    typeof onToggle !== "function";

  const label = pending
    ? saved
      ? "Removing..."
      : "Saving..."
    : loading
      ? "Loading..."
      : saved
        ? "Saved"
        : "Save";

  return (
    <div className={compact?"flex min-w-0 flex-col items-stretch gap-1":"inline-flex flex-col items-start gap-1"}>
      <button
        type="button"
        disabled={disabled}
        aria-pressed={known ? saved : undefined}
        aria-busy={pending || loading}
        aria-label={
          pending || loading
            ? label
            : saved
              ? "Remove from saved posts"
              : "Save post"
        }
        title={
          saved
            ? "Remove from saved posts"
            : "Save privately"
        }
        onClick={() => {
          if (!disabled) {
            void onToggle();
          }
        }}
        className={[
          "inline-flex min-h-11 items-center",
          compact?"flex-col sm:flex-row w-full px-1 text-[11px] sm:text-sm":"px-3 text-sm",
          "justify-center gap-2 rounded-lg",
          "py-2 font-medium",
          "transition-colors",
          "focus-visible:outline-none",
          "focus-visible:ring-2",
          "focus-visible:ring-blue-500",
          "focus-visible:ring-offset-2",
          "disabled:cursor-not-allowed",
          "disabled:opacity-60",
          saved
            ? "text-blue-600 hover:bg-blue-50"
            : "text-slate-600 hover:bg-slate-100"
        ].join(" ")}
      >
        {pending || loading ? (
          <svg
            aria-hidden="true"
            className="h-5 w-5 animate-spin"
            viewBox="0 0 24 24"
            fill="none"
          >
            <circle
              cx="12"
              cy="12"
              r="9"
              stroke="currentColor"
              strokeWidth="2"
              opacity="0.25"
            />
            <path
              d="M12 3a9 9 0 0 1 9 9"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
            />
          </svg>
        ) : (
          <svg
            aria-hidden="true"
            className="h-5 w-5"
            viewBox="0 0 24 24"
            fill={saved ? "currentColor" : "none"}
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M6 4h12v17l-6-4-6 4z" />
          </svg>
        )}

        <span>{compact&&(loading||pending)?"Save":label}</span>
      </button>

      {error && (
        <span
          role="status"
          className="max-w-48 text-xs text-red-600"
        >
          {error}
        </span>
      )}
    </div>
  );
}
