import { useEffect, useState } from "react";
import { ResizablePanel } from "../layout/ResizablePanel";
import { CellEditor } from "./CellEditor";
import { CloseIcon, KeyIcon, TrashIcon } from "./icons";
import { isJsonColumn } from "./json";
import { JsonView } from "./JsonView";
import { CellValue, type GridColumn } from "./ResultGrid";

type Props = {
  columns: GridColumn[];
  row: (string | null)[];
  rowNumber: number;
  onCellEdit?: (column: GridColumn, value: string | null) => Promise<void>;
  onDelete?: () => Promise<void>;
  onClose: () => void;
};

export function RowInspector({ columns, row, rowNumber, onCellEdit, onDelete, onClose }: Props) {
  const [editing, setEditing] = useState<number | null>(null);
  const [deleting, setDeleting] = useState<"confirm" | "running" | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    setEditing(null);
    setDeleting(null);
    setDeleteError(null);
  }, [row]);

  const deleteRow = async () => {
    if (!onDelete) return;
    setDeleting("running");
    setDeleteError(null);
    try {
      await onDelete();
    } catch (e) {
      setDeleteError(String(e));
      setDeleting(null);
    }
  };

  return (
    <ResizablePanel
      side="right"
      storageKey="inspectorWidth"
      defaultWidth={288}
      minWidth={220}
      maxShare={0.9}
      className="flex flex-col border-l border-ink-800 bg-ink-900/50"
    >
      <header className="flex items-center justify-between px-4 py-3">
        <span className="flex-1 font-medium text-ink-100">
          Row <span className="font-mono tabular-nums">{rowNumber}</span>
        </span>
        {onDelete && deleting === null && (
          <button
            title="Delete row"
            onClick={() => setDeleting("confirm")}
            className="rounded p-1.5 text-ink-500 hover:bg-danger-950 hover:text-danger-300"
          >
            <TrashIcon className="size-3.5" />
          </button>
        )}
        {deleting !== null && (
          <>
            <button
              onClick={() => setDeleting(null)}
              disabled={deleting === "running"}
              className="rounded px-2 py-0.5 text-xs text-ink-400 hover:bg-ink-800 disabled:opacity-40"
            >
              Cancel
            </button>
            <button
              onClick={deleteRow}
              disabled={deleting === "running"}
              className="rounded bg-danger-950 px-2 py-0.5 text-xs font-medium text-danger-300 hover:text-danger-400 disabled:opacity-40"
            >
              {deleting === "running" ? "Deleting…" : "Delete row"}
            </button>
          </>
        )}
        <button
          title="Close"
          onClick={onClose}
          className="rounded p-1.5 text-ink-500 hover:bg-ink-800 hover:text-ink-100"
        >
          <CloseIcon className="size-3" />
        </button>
      </header>
      {deleteError && (
        <p className="mx-4 mb-2 rounded bg-danger-950 px-2 py-1 text-xs whitespace-pre-wrap text-danger-300">
          {deleteError}
        </p>
      )}
      <dl className="flex-1 overflow-y-auto px-4">
        {columns.map((column) => {
          const { info, index, foreignKeys, rowKey } = column;
          const value = row[index];
          const editable = onCellEdit && rowKey?.every((k) => row[k.index] !== null);
          return (
            <div key={index} className="border-b border-ink-800/60 py-2">
              <dt className="flex items-center gap-1 text-[11px] text-ink-400">
                {info.isPrimaryKey && <KeyIcon />}
                <span className="truncate font-medium text-ink-300">{info.name}</span>
                <span className="shrink-0">· {info.dataType}</span>
                {foreignKeys.map((fk) => (
                  <span key={fk.name} className="ml-auto shrink-0 truncate text-brand-400">
                    → {fk.referencedTable}
                  </span>
                ))}
              </dt>
              <dd className="mt-1 font-mono text-xs break-all text-ink-100">
                {editable && editing === index ? (
                  <CellEditor
                    initial={value}
                    column={info}
                    floating={false}
                    onSave={async (next) => {
                      await onCellEdit(column, next);
                      setEditing(null);
                    }}
                    onCancel={() => setEditing(null)}
                  />
                ) : (
                  <div
                    onDoubleClick={editable ? () => setEditing(index) : undefined}
                    className={`-mx-1 rounded px-1 py-0.5 whitespace-pre-wrap ${editable ? "hover:bg-ink-800" : ""} ${foreignKeys.length > 0 ? "text-brand-400" : ""}`}
                  >
                    {value !== null && isJsonColumn(info) ? (
                      <JsonView text={value} />
                    ) : (
                      <CellValue value={value} column={info} />
                    )}
                  </div>
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      {onCellEdit && (
        <p className="px-4 py-3 text-[11px] text-ink-500">Double-click a value to edit it.</p>
      )}
    </ResizablePanel>
  );
}
