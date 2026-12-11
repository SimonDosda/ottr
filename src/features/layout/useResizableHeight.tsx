import { useEffect, useRef, useState } from "react";

/** Room kept below a resized editor, so the results under it stay in view. */
const ROOM_BELOW = 160;

function storedHeight(storageKey: string) {
  try {
    return Number(localStorage.getItem(storageKey)) || null;
  } catch {
    return null;
  }
}

/**
 * The height of an element that sizes to its content until its handle is dragged, then keeps the
 * dragged height between launches. Double-clicking the handle goes back to sizing to content.
 */
export function useResizableHeight(storageKey: string, minHeight: number) {
  const [height, setHeight] = useState<number | null>(() => storedHeight(storageKey));
  const [dragging, setDragging] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!dragging || !ref.current) return;
    const { top } = ref.current.getBoundingClientRect();
    const resize = (e: MouseEvent) =>
      setHeight(Math.max(minHeight, Math.min(window.innerHeight - ROOM_BELOW, e.clientY - top)));
    const stop = () => setDragging(false);
    document.addEventListener("mousemove", resize);
    document.addEventListener("mouseup", stop);
    document.body.style.cursor = "row-resize";
    document.body.style.userSelect = "none";
    return () => {
      document.removeEventListener("mousemove", resize);
      document.removeEventListener("mouseup", stop);
      document.body.style.cursor = "";
      document.body.style.userSelect = "";
    };
  }, [dragging, minHeight]);

  useEffect(() => {
    if (dragging) return;
    try {
      if (height === null) localStorage.removeItem(storageKey);
      else localStorage.setItem(storageKey, String(Math.round(height)));
    } catch {
      // The height is only a convenience, it goes back to fitting the content without storage.
    }
  }, [dragging, height, storageKey]);

  const handle = (
    <div
      title="Drag to resize, double-click to fit the text"
      onMouseDown={(e) => {
        e.preventDefault();
        if (height === null && ref.current) setHeight(ref.current.getBoundingClientRect().height);
        setDragging(true);
      }}
      onDoubleClick={() => setHeight(null)}
      className="group -my-1 flex h-2.5 cursor-row-resize items-center justify-center"
    >
      <div
        className={`h-1 w-10 rounded-full transition-colors group-hover:bg-brand-500/60 ${
          dragging ? "bg-brand-500/60" : "bg-ink-700"
        }`}
      />
    </div>
  );

  return { height, ref, handle };
}

/** CodeMirror's size props: the dragged height, else growing with the text between two bounds. */
export const editorSize = (height: number | null, minHeight: string, maxHeight: string) =>
  height === null ? { minHeight, maxHeight } : { height: `${height}px` };
