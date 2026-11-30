import { useEffect, useState } from "react";

type Props = {
  sql: string;
  isCustom: boolean;
  onRun: (sql: string) => void;
  onReset: () => void;
};

export function SqlPanel({ sql, isCustom, onRun, onReset }: Props) {
  const [draft, setDraft] = useState(sql);

  useEffect(() => setDraft(sql), [sql]);

  return (
    <div className="flex flex-col gap-1.5 border-b border-ink-800 px-4 py-2">
      <textarea
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            onRun(draft);
          }
        }}
        spellCheck={false}
        rows={Math.min(12, Math.max(3, draft.split("\n").length))}
        className="w-full resize-y rounded border border-ink-700 bg-ink-900 px-2 py-1.5 font-mono text-xs text-ink-100 outline-none focus:border-brand-500"
      />
      <div className="flex items-center gap-2 text-xs">
        <span className="flex-1 text-ink-500">
          {isCustom
            ? "Custom SQL: foreign keys can be expanded on top of it. Sort, filters and editing are off."
            : "Generated from the shown columns, filters, sort and expansions. Edit it to run your own query."}
        </span>
        {isCustom && (
          <button onClick={onReset} className="rounded px-2 py-0.5 text-ink-300 hover:bg-ink-800">
            Reset to generated
          </button>
        )}
        <button
          onClick={() => onRun(draft)}
          disabled={draft.trim() === ""}
          title="⌘↵"
          className="rounded bg-brand-600 px-2 py-0.5 font-medium text-white hover:bg-brand-500 disabled:opacity-40"
        >
          Run
        </button>
      </div>
    </div>
  );
}
