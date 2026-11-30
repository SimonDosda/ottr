export function KeyIcon() {
  return (
    <svg viewBox="0 0 16 16" className="size-3.5 shrink-0 text-key" fill="none" stroke="currentColor" strokeWidth="1.6">
      <title>Primary key</title>
      <circle cx="5" cy="8" r="3" />
      <path d="M8 8h6.5M12 8v2.5M14.5 8v2" strokeLinecap="round" />
    </svg>
  );
}

export function SortIcon({ direction }: { direction: "asc" | "desc" | null }) {
  const on = "fill-brand-400";
  const off = direction ? "fill-ink-600" : "fill-ink-500";
  return (
    <svg viewBox="0 0 12 16" className="h-3.5 w-2.5">
      <path d="M6 1.5 10.5 7h-9z" className={direction === "asc" ? on : off} />
      <path d="M6 14.5 1.5 9h9z" className={direction === "desc" ? on : off} />
    </svg>
  );
}

export function FunnelIcon({ active }: { active: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={`size-3.5 ${active ? "fill-brand-400 text-brand-400" : "fill-none text-ink-500"}`}
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinejoin="round"
    >
      <path d="M2 2.5h12L9.5 8.5v5L6.5 12V8.5z" />
    </svg>
  );
}

export function LinkIcon({ active }: { active: boolean }) {
  return (
    <svg
      viewBox="0 0 16 16"
      className={`size-3.5 ${active ? "text-brand-400" : "text-ink-500"}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
    >
      <path d="M6.5 9.5 9.5 6.5" />
      <path d="M7 4.5 8.5 3a2.5 2.5 0 0 1 3.5 3.5L10.5 8" />
      <path d="M9 11.5 7.5 13A2.5 2.5 0 0 1 4 9.5L5.5 8" />
    </svg>
  );
}

export function EyeOffIcon() {
  return (
    <svg
      viewBox="0 0 16 16"
      className="size-3.5 text-ink-500"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
    >
      <path d="M1.5 8s2.5-4.5 6.5-4.5S14.5 8 14.5 8 12 12.5 8 12.5 1.5 8 1.5 8z" />
      <circle cx="8" cy="8" r="2" />
      <path d="M2.5 13.5 13.5 2.5" />
    </svg>
  );
}
