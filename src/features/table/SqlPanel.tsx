import { Prec } from "@codemirror/state";
import { keymap } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";
import { useEffect, useMemo, useRef, useState } from "react";
import { useExplorer, type SelectedTable } from "../../stores/explorer";
import { editorSize, useResizableHeight } from "../layout/useResizableHeight";
import { sqlFromAnswer, sqlPrompt, type AskModel } from "./sqlAssistant";
import { formatSql, sqlEditorTheme, sqlLanguage } from "./sqlEditor";

type Props = {
  table: SelectedTable;
  sql: string;
  onRun: (sql: string) => void;
  onReset: () => void;
  /** Missing where no language model can be reached, which hides the box to ask for a query. */
  ask?: AskModel;
};

export function SqlPanel({ table, sql, onRun, onReset, ask }: Props) {
  const { connectionId } = table;
  const [draft, setDraft] = useState(sql);
  const [formatError, setFormatError] = useState<string | null>(null);
  const [request, setRequest] = useState("");
  const [asking, setAsking] = useState<AbortController | null>(null);
  const [askError, setAskError] = useState<string | null>(null);
  const columns = useExplorer((s) => s.columns[connectionId]);
  const loadColumns = useExplorer((s) => s.loadColumns);
  const editorHeight = useResizableHeight("sqlPanelHeight", 48);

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

  const askForSql = async () => {
    if (!ask || request.trim() === "") return;
    const controller = new AbortController();
    const before = draft;
    let answer = "";
    setAsking(controller);
    setAskError(null);
    try {
      await ask(
        sqlPrompt(request, draft, columns ?? [], table),
        (text) => {
          answer += text;
          edit(sqlFromAnswer(answer));
        },
        controller.signal,
      );
      if (controller.signal.aborted) {
        edit(before);
        return;
      }
      try {
        edit(formatSql(sqlFromAnswer(answer)));
      } catch {}
    } catch (e) {
      edit(before);
      if (!controller.signal.aborted) setAskError(e instanceof Error ? e.message : String(e));
    } finally {
      setAsking(null);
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
      {ask && (
        <form
          className="flex items-center gap-2 text-xs"
          onSubmit={(e) => {
            e.preventDefault();
            void askForSql();
          }}
        >
          <input
            className="flex-1 rounded border border-ink-700 bg-ink-950 px-2 py-1 text-ink-100 outline-none focus:border-brand-500"
            value={request}
            placeholder="Ask for a query, like “orders over 100 € from this month”"
            onChange={(e) => setRequest(e.target.value)}
            disabled={!!asking}
          />
          {asking ? (
            <button
              type="button"
              onClick={() => asking.abort()}
              className="rounded px-2 py-0.5 text-ink-300 hover:bg-ink-800"
            >
              Stop
            </button>
          ) : (
            <button
              type="submit"
              disabled={request.trim() === ""}
              title="↵"
              className="rounded px-2 py-0.5 text-ink-300 hover:bg-ink-800 disabled:opacity-40"
            >
              Ask
            </button>
          )}
        </form>
      )}
      {askError && <span className="text-xs text-danger-300">{askError}</span>}
      <div ref={editorHeight.ref}>
        <CodeMirror
          value={draft}
          onChange={edit}
          extensions={extensions}
          theme={sqlEditorTheme}
          basicSetup={{ lineNumbers: false, foldGutter: false, highlightActiveLine: false }}
          {...editorSize(editorHeight.height, "4.5rem", "18rem")}
        />
      </div>
      {editorHeight.handle}
      <div className="flex items-center gap-2 text-xs">
        <span className={`flex-1 ${formatError ? "text-danger-300" : "text-ink-500"}`}>
          {formatError
            ? `Could not format: ${formatError}`
            : "The grid's sort, filters, column moves and foreign key expansions edit this query. Cells can be edited when their table's primary key is shown."}
        </span>
        <button
          onClick={onReset}
          title="Back to all of the table's columns"
          className="rounded px-2 py-0.5 text-ink-300 hover:bg-ink-800"
        >
          Reset
        </button>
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
