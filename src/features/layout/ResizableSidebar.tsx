import { useEffect, useState, type ReactNode } from "react";

const MIN_WIDTH = 180;
const MAX_WIDTH = 600;
const DEFAULT_WIDTH = 256;
const STORAGE_KEY = "sidebarWidth";

const clamp = (width: number) => Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, width));

function storedWidth() {
  try {
    const width = Number(localStorage.getItem(STORAGE_KEY));
    return width ? clamp(width) : DEFAULT_WIDTH;
  } catch {
    return DEFAULT_WIDTH;
  }
}

export function ResizableSidebar({ children }: { children: ReactNode }) {
  const [width, setWidth] = useState(storedWidth);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    if (!dragging) return;
    const resize = (e: MouseEvent) => setWidth(clamp(e.clientX));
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
  }, [dragging]);

  useEffect(() => {
    if (dragging) return;
    try {
      localStorage.setItem(STORAGE_KEY, String(width));
    } catch {
      // The width is only a convenience, it resets to the default when storage is unavailable.
    }
  }, [dragging, width]);

  return (
    <aside
      style={{ width }}
      className="relative shrink-0 border-r border-ink-800 bg-ink-900/50"
    >
      {children}
      <div
        title="Drag to resize, double-click to reset"
        onMouseDown={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDoubleClick={() => setWidth(DEFAULT_WIDTH)}
        className={`absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize transition-colors hover:bg-brand-500/40 ${
          dragging ? "bg-brand-500/40" : ""
        }`}
      />
    </aside>
  );
}
