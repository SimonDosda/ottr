import { Prec } from "@codemirror/state";
import { keymap, type EditorView } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";
import { useEffect, useMemo, useRef, useState } from "react";
import { commands, type SandboxRun_Serialize as SandboxRun } from "../../bindings";
import { useConnections } from "../../stores/connections";
import { useExplorer } from "../../stores/explorer";
import { OtterLoader } from "../layout/OtterLoader";
import { rangeBounds, ResultGrid, type CellRange, type GridColumn } from "../results/ResultGrid";
import { formatSql, sqlEditorTheme, sqlLanguage } from "../table/sqlEditor";
import { resultLabel, sandboxDraftKey, shownFirst, sqlToRun } from "./sandbox";

type Run =
  | { status: "idle" }
  | { status: "running" }
  | { status: "done"; run: SandboxRun; shown: number }
  | { status: "error"; error: string };

/** Free-form SQL on a connection: any statements, run as written, with what each one gave back. */
export function SqlSandbox({ connectionId }: { connectionId: string }) {
  const profile = useConnections((s) => s.profiles.find((p) => p.id === connectionId));
  const columns = useExplorer((s) => s.columns[connectionId]);
  const loadColumns = useExplorer((s) => s.loadColumns);
  const [draft, setDraft] = useState(() => localStorage.getItem(sandboxDraftKey(connectionId)) ?? "");
  const [formatError, setFormatError] = useState<string | null>(null);
  const [run, setRun] = useState<Run>({ status: "idle" });
  const [selection, setSelection] = useState<CellRange | null>(null);
  const view = useRef<EditorView | null>(null);

  useEffect(() => {
    if (!columns) void loadColumns(connectionId);
  }, [columns, connectionId, loadColumns]);

  const edit = (text: string) => {
    setDraft(text);
    setFormatError(null);
    localStorage.setItem(sandboxDraftKey(connectionId), text);
  };

  const format = () => {
    try {
      edit(formatSql(draft));
    } catch (e) {
      setFormatError(e instanceof Error ? e.message.split("\n")[0] : String(e));
    }
  };

  /** Runs the selected text when there is one, else everything. */
  const execute = async () => {
    const state = view.current?.state;
    const sql = sqlToRun(draft, state?.sliceDoc(state.selection.main.from, state.selection.main.to) ?? "");
    if (sql.trim() === "" || run.status === "running") return;
    setRun({ status: "running" });
    setSelection(null);
    try {
      const result = await commands.runSql(connectionId, sql);
      setRun({ status: "done", run: result, shown: shownFirst(result.results) });
    } catch (e) {
      setRun({ status: "error", error: String(e) });
    }
  };

  const actions = useRef({ execute, format });
  actions.current = { execute, format };

  const extensions = useMemo(
    () => [
      sqlLanguage(columns ?? []),
      Prec.highest(
        keymap.of([
          { key: "Mod-Enter", run: () => (void actions.current.execute(), true) },
          { key: "Shift-Alt-f", run: () => (actions.current.format(), true) },
        ]),
      ),
    ],
    [columns],
  );

  const shown = run.status === "done" ? run.run.results[run.shown] : undefined;
  const gridColumns: GridColumn[] = (shown?.columns ?? []).map((name, index) => ({
    info: { name, dataType: "", isPrimaryKey: false, enumValues: null },
    index,
    path: [],
    foreignKeys: [],
  }));

  /** ⌘C copies the selected cells as tab-separated lines, which spreadsheets paste as cells. */
  useEffect(() => {
    if (!selection || !shown) return;
    const copy = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key !== "c") return;
      const focused = document.activeElement;
      if (focused instanceof HTMLInputElement || focused instanceof HTMLTextAreaElement) return;
      if (focused instanceof HTMLElement && (focused.isContentEditable || focused.closest(".cm-editor"))) return;
      e.preventDefault();
      const { rows, columns } = rangeBounds(selection);
      const text = shown.rows
        .slice(rows[0], rows[1] + 1)
        .map((row) => row.slice(columns[0], columns[1] + 1).map((v) => v ?? "").join("\t"))
        .join("\n");
      void navigator.clipboard.writeText(text);
    };
    document.addEventListener("keydown", copy);
    return () => document.removeEventListener("keydown", copy);
  }, [selection, shown]);

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <header className="flex items-baseline gap-3 px-5 pt-4 pb-2">
        <h1 className="text-lg font-semibold text-ink-50">SQL sandbox</h1>
        {profile && <span className="truncate text-xs text-ink-500">{profile.name}</span>}
      </header>

      <div className="flex flex-col gap-1.5 border-b border-ink-800 px-5 pb-2">
        <CodeMirror
          value={draft}
          onChange={edit}
          onCreateEditor={(editor) => (view.current = editor)}
          extensions={extensions}
          theme={sqlEditorTheme}
          placeholder="Write any SQL, several statements included, and run it with ⌘↵"
          basicSetup={{ lineNumbers: true, foldGutter: false, highlightActiveLine: false }}
          minHeight="7rem"
          maxHeight="40vh"
          autoFocus
        />
        <div className="flex items-center gap-2 text-xs">
          <span className={`flex-1 ${formatError ? "text-danger-300" : "text-ink-500"}`}>
            {formatError
              ? `Could not format: ${formatError}`
              : "Runs the selection, or everything. Statements run as written and commit, together: if one fails, none of them is kept."}
          </span>
          <button
            onClick={format}
            disabled={draft.trim() === ""}
            title="⇧⌥F"
            className="rounded px-2 py-0.5 text-ink-300 hover:bg-ink-800 disabled:opacity-40"
          >
            Format
          </button>
          <button
            onClick={() => void execute()}
            disabled={draft.trim() === "" || run.status === "running"}
            title="⌘↵"
            className="rounded bg-brand-600 px-2 py-0.5 font-medium text-white hover:bg-brand-500 disabled:opacity-40"
          >
            Run
          </button>
        </div>
      </div>

      {run.status === "error" && (
        <p className="mx-5 mt-3 rounded bg-danger-950 px-3 py-2 text-xs whitespace-pre-wrap text-danger-300">
          {run.error}
        </p>
      )}

      {run.status === "done" && run.run.results.length > 1 && (
        <nav className="flex flex-wrap gap-1 px-5 pt-3 text-xs">
          {run.run.results.map((result, i) => (
            <button
              key={i}
              onClick={() => {
                setRun({ ...run, shown: i });
                setSelection(null);
              }}
              className={`rounded px-2 py-0.5 tabular-nums ${
                i === run.shown ? "bg-brand-900 text-ink-50" : "text-ink-400 hover:bg-ink-800"
              }`}
            >
              {i + 1} · {resultLabel(result)}
            </button>
          ))}
        </nav>
      )}

      <div className="mx-5 mt-3 flex min-h-0 flex-1 overflow-hidden rounded-lg border border-ink-800 bg-ink-900/40">
        <div className="min-w-0 flex-1 overflow-auto">
          {run.status === "running" && (
            <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-ink-400">
              <OtterLoader className="size-32" />
              Running…
            </div>
          )}
          {run.status === "idle" && (
            <p className="flex h-full items-center justify-center text-xs text-ink-500">Results show here.</p>
          )}
          {run.status === "done" && !shown && (
            <p className="flex h-full items-center justify-center text-xs text-ink-500">Nothing to run.</p>
          )}
          {shown && shown.columns === null && (
            <p className="flex h-full items-center justify-center text-xs text-ink-400">{resultLabel(shown)}</p>
          )}
          {shown && shown.columns !== null && (
            <ResultGrid
              columns={gridColumns}
              rows={shown.rows}
              firstRowNumber={1}
              selection={selection}
              onSelectionChange={setSelection}
            />
          )}
        </div>
      </div>

      <footer className="flex items-center gap-3 px-5 py-3 text-xs text-ink-400">
        {run.status === "done" && (
          <>
            {shown?.columns && (
              <span className="tabular-nums">
                {shown.rows.length < shown.rowCount
                  ? `First ${shown.rows.length} of ${shown.rowCount} rows`
                  : resultLabel(shown)}
              </span>
            )}
            <span className="text-ink-500 tabular-nums">
              {run.run.results.length === 1 ? "" : `${run.run.results.length} statements · `}
              {run.run.elapsedMs} ms
            </span>
          </>
        )}
      </footer>
    </div>
  );
}
