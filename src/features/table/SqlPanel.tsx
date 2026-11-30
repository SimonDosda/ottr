import { Prec } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";
import { useEffect, useMemo, useRef, useState } from "react";
import { useExplorer } from "../../stores/explorer";
import { formatSql, sqlEditorTheme, sqlLanguage } from "./sqlEditor";

type Props = {
  connectionId: string;
  sql: string;
  isCustom: boolean;
  onRun: (sql: string) => void;
  onReset: () => void;
};

export function SqlPanel({ connectionId, sql, isCustom, onRun, onReset }: Props) {
  const [draft, setDraft] = useState(sql);
  const [formatError, setFormatError] = useState<string | null>(null);
  const columns = useExplorer((s) => s.columns[connectionId]);
  const loadColumns = useExplorer((s) => s.loadColumns);

  useEffect(() => setDraft(sql), [sql]);
  useEffect(() => {
    if (!columns) void loadColumns(connectionId);
  }, [columns, connectionId, loadColumns]);

  const edit = (text: string) => {
    setDraft(text);
    setFormatError(null);
  };

  const format = () => {
    try {
      edit(formatSql(draft));
    } catch (e) {
      setFormatError(e instanceof Error ? e.message.split("\n")[0] : String(e));
    }
  };

  const actions = useRef({ run: () => onRun(draft), format });
  actions.current = { run: () => onRun(draft), format };

  const extensions = useMemo(
    () => [
      sqlLanguage(columns ?? []),
      Prec.highest(
        keymap.of([
          { key: "Mod-Enter", run: () => (actions.current.run(), true) },
          { key: "Shift-Alt-f", run: () => (actions.current.format(), true) },
        ]),
      ),
    ],
    [columns],
  );

  return (
    <div className="flex flex-col gap-1.5 border-b border-ink-800 px-4 py-2">
      <CodeMirror
        value={draft}
        onChange={edit}
        extensions={extensions}
        theme={sqlEditorTheme}
        basicSetup={{ lineNumbers: false, foldGutter: false, highlightActiveLine: false }}
        minHeight="4.5rem"
        maxHeight="18rem"
      />
      <div className="flex items-center gap-2 text-xs">
        <span className={`flex-1 ${formatError ? "text-danger-300" : "text-ink-500"}`}>
          {formatError
            ? `Could not format: ${formatError}`
            : isCustom
              ? "Custom SQL: the grid's sort, filters, column moves and foreign key expansions edit it. Cells can be edited when their table's primary key is shown."
              : "Generated from the shown columns, filters, sort and expansions. Edit it to run your own query."}
        </span>
        {isCustom && (
          <button onClick={onReset} className="rounded px-2 py-0.5 text-ink-300 hover:bg-ink-800">
            Reset to generated
          </button>
        )}
        <button
          onClick={format}
          disabled={draft.trim() === ""}
          title="⇧⌥F"
          className="rounded px-2 py-0.5 text-ink-300 hover:bg-ink-800 disabled:opacity-40"
        >
          Format
        </button>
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
