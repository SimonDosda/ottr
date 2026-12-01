import { useEffect, useRef } from "react";
import type { ColumnRef } from "../../bindings";

type Props = {
  hidden: ColumnRef[];
  label: (column: ColumnRef) => string;
  onShow: (column: ColumnRef) => void;
  onShowAll: () => void;
  onClose: () => void;
};

export function HiddenColumnsPopover({ hidden, label, onShow, onShowAll, onClose }: Props) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const closeOnOutsideClick = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    return () => document.removeEventListener("mousedown", closeOnOutsideClick);
  }, [onClose]);

  return (
    <div
      ref={ref}
      className="absolute top-full right-0 z-20 mt-1 flex w-56 flex-col rounded border border-ink-700 bg-ink-900 p-1 font-sans text-xs shadow-xl"
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <ul className="max-h-64 overflow-y-auto">
        {hidden.map((column) => (
          <li key={[...(column.path ?? []), column.column].join(".")}>
            <button
              onClick={() => onShow(column)}
              title="Show column"
              className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-ink-300 hover:bg-ink-800 hover:text-ink-100"
            >
              <span className="flex-1 truncate font-mono">{label(column)}</span>
              <span className="text-ink-500">Show</span>
            </button>
          </li>
        ))}
      </ul>
      <button
        onClick={onShowAll}
        className="mt-1 rounded border-t border-ink-800 px-2 py-1 text-left text-brand-400 hover:bg-ink-800"
      >
        Show all
      </button>
    </div>
  );
}
