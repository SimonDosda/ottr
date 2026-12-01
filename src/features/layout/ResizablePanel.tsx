import { useEffect, useRef, useState, type ReactNode } from "react";

type Props = {
  /** The window edge the panel sits against. Its handle is on the opposite edge. */
  side: "left" | "right";
  /** Where the width is remembered between launches. */
  storageKey: string;
  defaultWidth: number;
  minWidth: number;
  maxWidth?: number;
  /** Largest share of the parent's width the panel can take, between 0 and 1. */
  maxShare?: number;
  className?: string;
  children: ReactNode;
};

function storedWidth(storageKey: string, clamp: (width: number) => number, defaultWidth: number) {
  try {
    const width = Number(localStorage.getItem(storageKey));
    return width ? clamp(width) : defaultWidth;
  } catch {
    return defaultWidth;
  }
}

export function ResizablePanel({
  side,
  storageKey,
  defaultWidth,
  minWidth,
  maxWidth = Infinity,
  maxShare = 1,
  className = "",
  children,
}: Props) {
  const [width, setWidth] = useState(() =>
    storedWidth(storageKey, (w) => Math.min(maxWidth, Math.max(minWidth, w)), defaultWidth),
  );
  const [dragging, setDragging] = useState(false);
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    if (!dragging || !ref.current) return;
    const { left, right } = ref.current.getBoundingClientRect();
    const parentWidth = ref.current.parentElement?.clientWidth ?? Infinity;
    const largest = Math.min(maxWidth, parentWidth * maxShare);
    const resize = (e: MouseEvent) => {
      const dragged = side === "left" ? e.clientX - left : right - e.clientX;
      setWidth(Math.min(largest, Math.max(minWidth, dragged)));
    };
    const stop = () => setDragging(false);
    document.addEventListener("mousemove", resize);
    document.addEventListener("mouseup", stop);
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    return () => {
      document.removeEventListener("mousemove", resize);
      document.removeEventListener("mouseup", stop);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [dragging, side, minWidth, maxWidth, maxShare]);

  useEffect(() => {
    if (dragging) return;
    try {
      localStorage.setItem(storageKey, String(width));
    } catch {
      // The width is only a convenience, it resets to the default when storage is unavailable.
    }
  }, [dragging, width, storageKey]);

  return (
    <aside ref={ref} style={{ width, maxWidth: `${maxShare * 100}%` }} className={`relative shrink-0 ${className}`}>
      {children}
      <div
        title="Drag to resize, double-click to reset"
        onMouseDown={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDoubleClick={() => setWidth(defaultWidth)}
        className={`absolute inset-y-0 z-10 w-2 cursor-col-resize transition-colors hover:bg-brand-500/40 ${
          side === "left" ? "-right-1" : "-left-1"
        } ${dragging ? "bg-brand-500/40" : ""}`}
      />
    </aside>
  );
}
