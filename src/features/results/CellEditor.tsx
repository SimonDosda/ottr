import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import type { ColumnInfo } from "../../bindings";
import { choicesFor, type Choice } from "./columnTypes";

type Props = {
  initial: string | null;
  column: ColumnInfo;
  onSave: (value: string | null) => Promise<void>;
  onCancel: () => void;
  /** Floats over the cell it edits, instead of taking its place in the layout. */
  floating?: boolean;
};

type Editor =
  | { kind: "choice"; options: Choice[] }
  | { kind: "number"; step: "1" | "any" }
  | { kind: "text" };

const integerTypes = new Set(["smallint", "integer", "bigint"]);
const decimalType = /^(real|double precision|numeric(\(.+\))?)$/;

function editorFor(column: ColumnInfo): Editor {
  const options = choicesFor(column);
  if (options) return { kind: "choice", options };
  if (integerTypes.has(column.dataType)) return { kind: "number", step: "1" };
  if (decimalType.test(column.dataType)) return { kind: "number", step: "any" };
  return { kind: "text" };
}

const fieldClass =
  "w-full rounded bg-ink-950 px-1.5 py-1 font-mono text-xs text-ink-100 outline-none";

export function CellEditor({ initial, column, onSave, onCancel, floating = true }: Props) {
  const editor = editorFor(column);
  const [value, setValue] = useState(initial ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const cancelOnOutsideClick = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onCancel();
    };
    document.addEventListener("mousedown", cancelOnOutsideClick);
    return () => document.removeEventListener("mousedown", cancelOnOutsideClick);
  }, [onCancel]);

  const save = async (next: string | null) => {
    setSaving(true);
    setError(null);
    try {
      await onSave(next);
    } catch (e) {
      setError(String(e));
      setSaving(false);
    }
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === "Escape") onCancel();
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (value !== "" || editor.kind === "text") save(value);
    }
  };

  return (
    <div
      ref={ref}
      className={`flex flex-col gap-1.5 rounded border border-brand-500 bg-ink-900 p-1.5 font-sans ${
        floating ? "absolute top-0 left-0 z-20 w-80 min-w-full shadow-xl" : "w-full"
      }`}
    >
      {editor.kind === "choice" ? (
        <select
          className={fieldClass}
          value={initial ?? ""}
          disabled={saving}
          autoFocus
          onChange={(e) => save(e.target.value === "" ? null : e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && onCancel()}
        >
          {editor.options.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
          <option value="">NULL</option>
        </select>
      ) : editor.kind === "number" ? (
        <input
          type="number"
          step={editor.step}
          className={fieldClass}
          value={value}
          placeholder={initial === null ? "NULL" : undefined}
          disabled={saving}
          autoFocus
          onFocus={(e) => e.target.select()}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={onKeyDown}
        />
      ) : (
        <textarea
          className={`${fieldClass} min-h-16 resize-y`}
          value={value}
          placeholder={initial === null ? "NULL" : undefined}
          disabled={saving}
          autoFocus
          onFocus={(e) => e.target.select()}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={onKeyDown}
        />
      )}
      {error && (
        <p className="rounded bg-danger-950 px-2 py-1 text-xs whitespace-pre-wrap text-danger-300">
          {error}
        </p>
      )}
      {editor.kind !== "choice" && (
        <div className="flex items-center gap-1.5">
          <span className="flex-1 text-[11px] text-ink-500">
            {editor.kind === "text" ? "↵ save · ⇧↵ new line · esc cancel" : "↵ save · esc cancel"}
          </span>
          <button
            type="button"
            disabled={saving}
            onClick={() => save(null)}
            className="rounded px-2 py-0.5 text-xs text-ink-400 hover:bg-ink-800 disabled:opacity-40"
          >
            Set NULL
          </button>
          <button
            type="button"
            disabled={saving || (editor.kind === "number" && value === "")}
            onClick={() => save(value)}
            className="rounded bg-brand-600 px-2 py-0.5 text-xs font-medium text-white hover:bg-brand-500 disabled:opacity-40"
          >
            {saving ? "Saving…" : "Save"}
          </button>
        </div>
      )}
    </div>
  );
}
