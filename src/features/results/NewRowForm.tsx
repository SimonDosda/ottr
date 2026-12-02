import { useState } from "react";
import type { ColumnInfo, ColumnValue_Deserialize } from "../../bindings";
import { ResizablePanel } from "../layout/ResizablePanel";
import { choicesFor } from "./columnTypes";
import { CloseIcon, KeyIcon } from "./icons";
import { isJsonColumn } from "./json";

type Props = {
  columns: ColumnInfo[];
  onInsert: (values: ColumnValue_Deserialize[]) => Promise<void>;
  onClose: () => void;
};

const fieldClass =
  "w-full rounded bg-ink-950 px-1.5 py-1 font-mono text-xs text-ink-100 outline-none placeholder:text-ink-600 placeholder:italic focus:ring-1 focus:ring-brand-500";

/** Choice values can't be empty, so an empty one stands for the default in selects. */
const DEFAULT = "";
const NULL = "\0null";

/** Columns left out of `values` get their default. */
export function NewRowForm({ columns, onInsert, onClose }: Props) {
  const [values, setValues] = useState<Record<string, string | null>>({});
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = (column: string, value: string | null | undefined) =>
    setValues(({ [column]: _, ...others }) =>
      value === undefined ? others : { ...others, [column]: value },
    );

  const submit = async () => {
    setSaving(true);
    setError(null);
    try {
      await onInsert(Object.entries(values).map(([column, value]) => ({ column, value })));
    } catch (error) {
      setError(String(error));
      setSaving(false);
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
        <span className="font-medium text-ink-100">New row</span>
        <button
          title="Close"
          onClick={onClose}
          className="rounded p-1.5 text-ink-500 hover:bg-ink-800 hover:text-ink-100"
        >
          <CloseIcon className="size-3" />
        </button>
      </header>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !saving) void submit();
        }}
        className="flex min-h-0 flex-1 flex-col"
      >
        <dl className="flex-1 overflow-y-auto px-4">
          {columns.map((column, i) => {
            const value = values[column.name];
            const choices = choicesFor(column);
            return (
              <div key={column.name} className="border-b border-ink-800/60 py-2">
                <dt className="flex items-center gap-1 text-[11px] text-ink-400">
                  {column.isPrimaryKey && <KeyIcon />}
                  <span className="truncate font-medium text-ink-300">{column.name}</span>
                  <span className="shrink-0">· {column.dataType}</span>
                  {value !== undefined && (
                    <button
                      type="button"
                      onClick={() => set(column.name, undefined)}
                      className="ml-auto shrink-0 rounded px-1 text-ink-500 hover:bg-ink-800 hover:text-ink-100"
                    >
                      Default
                    </button>
                  )}
                  {value !== null && !choices && (
                    <button
                      type="button"
                      onClick={() => set(column.name, null)}
                      className={`${value === undefined ? "ml-auto" : ""} shrink-0 rounded px-1 text-ink-500 hover:bg-ink-800 hover:text-ink-100`}
                    >
                      NULL
                    </button>
                  )}
                </dt>
                <dd className="mt-1">
                  {choices ? (
                    <select
                      className={fieldClass}
                      autoFocus={i === 0}
                      value={value === undefined ? DEFAULT : value === null ? NULL : value}
                      onChange={(e) => {
                        const next = e.target.value;
                        set(column.name, next === DEFAULT ? undefined : next === NULL ? null : next);
                      }}
                    >
                      <option value={DEFAULT}>DEFAULT</option>
                      {choices.map((choice) => (
                        <option key={choice.value} value={choice.value}>
                          {choice.label}
                        </option>
                      ))}
                      <option value={NULL}>NULL</option>
                    </select>
                  ) : (
                    <textarea
                      rows={isJsonColumn(column) ? 4 : 1}
                      className={`${fieldClass} resize-y`}
                      spellCheck={false}
                      autoFocus={i === 0}
                      placeholder={value === null ? "NULL" : "DEFAULT"}
                      value={value ?? ""}
                      onChange={(e) => set(column.name, e.target.value || undefined)}
                    />
                  )}
                </dd>
              </div>
            );
          })}
        </dl>
        {error && (
          <p className="mx-4 mt-3 rounded bg-danger-950 px-2 py-1 text-xs whitespace-pre-wrap text-danger-300">
            {error}
          </p>
        )}
        <div className="flex items-center gap-2 px-4 py-3">
          <span className="flex-1 text-[11px] text-ink-500">⌘↵ insert · esc cancel</span>
          <button
            type="submit"
            disabled={saving}
            className="rounded bg-brand-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-brand-500 disabled:opacity-40"
          >
            {saving ? "Inserting…" : "Insert"}
          </button>
        </div>
      </form>
    </ResizablePanel>
  );
}
