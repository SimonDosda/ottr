import type { ReactNode } from "react";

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

function StrokeIcon({ className = "size-3.5", children }: { className?: string; children: ReactNode }) {
  return (
    <svg
      viewBox="0 0 24 24"
      className={`shrink-0 ${className}`}
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  );
}

export const TableIcon = ({ className }: { className?: string }) => (
  <StrokeIcon className={className}>
    <rect x="3" y="4" width="18" height="16" rx="2" />
    <path d="M3 10h18M9 10v10" />
  </StrokeIcon>
);

export const StarIcon = ({ className }: { className?: string }) => (
  <StrokeIcon className={className}>
    <path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" />
  </StrokeIcon>
);

export const CodeIcon = () => (
  <StrokeIcon>
    <path d="m8 7-5 5 5 5M16 7l5 5-5 5" />
  </StrokeIcon>
);

export const ReloadIcon = () => (
  <StrokeIcon>
    <path d="M20 11a8 8 0 1 0-2.3 5.7M20 4v7h-7" />
  </StrokeIcon>
);

export const SearchIcon = () => (
  <StrokeIcon>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </StrokeIcon>
);

export const PlusIcon = () => (
  <StrokeIcon>
    <path d="M12 5v14M5 12h14" />
  </StrokeIcon>
);

export const CloseIcon = ({ className = "size-2.5" }: { className?: string }) => (
  <StrokeIcon className={className}>
    <path d="M6 6l12 12M18 6 6 18" />
  </StrokeIcon>
);

export const ArrowDownIcon = ({ className }: { className?: string }) => (
  <StrokeIcon className={className}>
    <path d="M12 4v16m0 0-5-5m5 5 5-5" />
  </StrokeIcon>
);

export const TrashIcon = ({ className }: { className?: string }) => (
  <StrokeIcon className={className}>
    <path d="M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3" />
  </StrokeIcon>
);

export const PencilIcon = ({ className }: { className?: string }) => (
  <StrokeIcon className={className}>
    <path d="M15.5 5.5l3 3M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19z" />
  </StrokeIcon>
);
