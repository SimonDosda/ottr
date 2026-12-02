import { useEffect, useRef, useState } from "react";
import type { ColumnInfo } from "../../bindings";
import { CellEditor } from "../results/CellEditor";

const popoverClass =
  "absolute top-full right-0 z-20 mt-1 flex flex-col gap-2 rounded border border-ink-700 bg-ink-900 p-2 font-sans text-xs shadow-xl";

export function DeleteRowsPopover({
  count,
  table,
  onDelete,
  onClose,
}: {
  count: number;
  table: string;
  onDelete: () => Promise<void>;
  onClose: () => void;
}) {
  const [deleting, setDeleting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const closeOnOutsideClick = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    return () => document.removeEventListener("mousedown", closeOnOutsideClick);
  }, [onClose]);

  const confirm = async () => {
    setDeleting(true);
    setError(null);
    try {
      await onDelete();
      onClose();
    } catch (e) {
      setError(String(e));
      setDeleting(false);
    }
  };

  return (
    <div
      ref={ref}
      className={`${popoverClass} w-64`}
      onKeyDown={(e) => e.key === "Escape" && onClose()}
    >
      <p className="text-ink-200">
        Delete {count === 1 ? "this row" : `these ${count} rows`} from{" "}
        <span className="font-mono">{table}</span>? This can't be undone.
      </p>
      {error && <p className="break-words whitespace-pre-wrap text-danger-400">{error}</p>}
      <div className="flex justify-end gap-1.5">
        <button
          type="button"
          onClick={onClose}
          className="rounded px-2 py-1 text-ink-400 hover:bg-ink-800"
        >
          Cancel
        </button>
        <button
          type="button"
          autoFocus
          disabled={deleting}
          onClick={confirm}
          className="rounded bg-danger-950 px-2 py-1 font-medium text-danger-300 hover:text-danger-400 disabled:opacity-40"
        >
          {deleting ? "Deleting…" : count === 1 ? "Delete row" : `Delete ${count} rows`}
        </button>
      </div>
    </div>
  );
}

/** The editor follows the columns' type when they all share it, and is plain text otherwise. */
export function BulkEditPopover({
  count,
  columns,
  initial,
  onSave,
  onClose,
}: {
  count: number;
  columns: ColumnInfo[];
  initial: string | null;
  onSave: (value: string | null) => Promise<void>;
  onClose: () => void;
}) {
  const [first] = columns;
  const sameType = columns.every(
    (c) =>
      c.dataType === first.dataType &&
      JSON.stringify(c.enumValues ?? null) === JSON.stringify(first.enumValues ?? null),
  );
  const column = sameType
    ? first
    : { name: "", dataType: "text", isPrimaryKey: false, enumValues: null };

  return (
    <div className={`${popoverClass} w-80`}>
      <p className="text-ink-200">Set {count} cells to</p>
      <CellEditor
        initial={initial}
        column={column}
        floating={false}
        onSave={async (value) => {
          await onSave(value);
          onClose();
        }}
        onCancel={onClose}
      />
    </div>
  );
}
