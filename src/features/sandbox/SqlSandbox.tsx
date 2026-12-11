import { Prec } from "@codemirror/state";
import { keymap, type EditorView } from "@codemirror/view";
import CodeMirror from "@uiw/react-codemirror";
import { useEffect, useMemo, useRef, useState } from "react";
import { commands, type SandboxRun_Serialize as SandboxRun, type SavedQuery } from "../../bindings";
import { useConnections } from "../../stores/connections";
import { useExplorer } from "../../stores/explorer";
import { OtterLoader } from "../layout/OtterLoader";
import { editorSize, useResizableHeight } from "../layout/useResizableHeight";
import { rangeBounds, ResultGrid, type CellRange, type GridColumn } from "../results/ResultGrid";
import { formatSql, sqlEditorTheme, sqlLanguage } from "../table/sqlEditor";
import { currentStatement } from "./currentStatement";
import { resultLabel, sandboxDraftKey, shownFirst } from "./sandbox";
import { inPlace, statementAt } from "./statements";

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
  const [scratch, setScratch] = useState(() => localStorage.getItem(sandboxDraftKey(connectionId)) ?? "");
  const [queries, setQueries] = useState<SavedQuery[]>([]);
  /** The saved query being edited, else the scratch text. */
  const [openId, setOpenId] = useState<string | null>(null);
  /** Unsaved changes to saved queries, until OTTR quits. */
  const [edits, setEdits] = useState<Record<string, string>>({});
  const [naming, setNaming] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [formatError, setFormatError] = useState<string | null>(null);
  const [run, setRun] = useState<Run>({ status: "idle" });
  const [selection, setSelection] = useState<CellRange | null>(null);
  const view = useRef<EditorView | null>(null);
  const editorHeight = useResizableHeight("sandboxEditorHeight", 64);

  useEffect(() => {
    if (!columns) void loadColumns(connectionId);
  }, [columns, connectionId, loadColumns]);

  useEffect(() => {
    commands.listQueries(connectionId).then(setQueries, (e) => setSaveError(String(e)));
  }, [connectionId]);

  const open = queries.find((q) => q.id === openId) ?? null;
  const draft = open ? (edits[open.id] ?? open.sql) : scratch;
  const unsaved = !!open && edits[open.id] !== undefined && edits[open.id] !== open.sql;

  const edit = (text: string) => {
    setFormatError(null);
    if (open) setEdits((e) => ({ ...e, [open.id]: text }));
    else {
      setScratch(text);
      localStorage.setItem(sandboxDraftKey(connectionId), text);
    }
  };

  const format = () => {
    try {
      edit(formatSql(draft));
    } catch (e) {
      setFormatError(e instanceof Error ? e.message.split("\n")[0] : String(e));
    }
  };

  const store = async (query: SavedQuery) => {
    setSaveError(null);
    try {
      await commands.saveQuery(query);
      setQueries((qs) =>
        [...qs.filter((q) => q.id !== query.id), query].sort((a, b) =>
          a.name.localeCompare(b.name, undefined, { sensitivity: "base" }),
        ),
      );
      setEdits(({ [query.id]: _, ...rest }) => rest);
      setOpenId(query.id);
    } catch (e) {
      setSaveError(String(e));
    }
  };

  /** Saves the open query, or asks for a name to save the scratch text under. */
  const save = () => {
    if (open) void store({ ...open, sql: draft });
    else setNaming("");
  };

  const saveAs = (name: string) => {
    setNaming(null);
    void store({ id: crypto.randomUUID(), connectionId, name: name.trim(), sql: draft });
  };

  const remove = async (query: SavedQuery) => {
    setSaveError(null);
    try {
      await commands.deleteQuery(query.id);
      setQueries((qs) => qs.filter((q) => q.id !== query.id));
      if (openId === query.id) setOpenId(null);
    } catch (e) {
      setSaveError(String(e));
    }
  };

  const switchTo = (id: string | null) => {
    setOpenId(id);
    setNaming(null);
    setFormatError(null);
  };

  /**
   * Runs the selection or the statement under the cursor, or everything. A part keeps its place
   * in the text, so errors point at its line and column in the editor.
   */
  const execute = async (all: boolean) => {
    const state = view.current?.state;
    let sql = draft;
    if (!all && state) {
      const { from, to } = state.selection.main;
      const statement = from === to ? statementAt(draft, from) : { from, to };
      if (!statement) return;
      sql = inPlace(draft, statement.from, statement.to);
    }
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

  const actions = useRef({ execute, format, save });
  actions.current = { execute, format, save };

  const extensions = useMemo(
    () => [
      sqlLanguage(columns ?? []),
      currentStatement,
      Prec.highest(
        keymap.of([
          { key: "Mod-Enter", run: () => (void actions.current.execute(false), true) },
          { key: "Shift-Mod-Enter", run: () => (void actions.current.execute(true), true) },
          { key: "Mod-s", run: () => (actions.current.save(), true) },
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
      if (focused instanceof HTMLElement && (focused.isContentEditable || focused.closest(".cm-editor")))
        return;
      e.preventDefault();
      const { rows, columns } = rangeBounds(selection);
      const text = shown.rows
        .slice(rows[0], rows[1] + 1)
        .map((row) =>
          row
            .slice(columns[0], columns[1] + 1)
            .map((v) => v ?? "")
            .join("\t"),
        )
        .join("\n");
      void navigator.clipboard.writeText(text);
    };
    document.addEventListener("keydown", copy);
    return () => document.removeEventListener("keydown", copy);
  }, [selection, shown]);

  return (
    <div className="flex min-w-0 flex-1">
      <aside className="flex w-48 shrink-0 flex-col gap-0.5 border-r border-ink-800 px-2 py-4 text-xs">
        <h2 className="px-2 pb-1 text-[11px] font-semibold tracking-wider text-ink-400 uppercase">Queries</h2>
        <QueryItem
          name="Scratch"
          hint="Kept as you type, not saved"
          active={!open}
          onOpen={() => switchTo(null)}
        />
        {queries.map((query) => (
          <QueryItem
            key={query.id}
            name={query.name}
            active={query.id === openId}
            unsaved={edits[query.id] !== undefined && edits[query.id] !== query.sql}
            onOpen={() => switchTo(query.id)}
            onDelete={() => void remove(query)}
          />
        ))}
        {queries.length === 0 && (
          <p className="px-2 pt-2 text-ink-500">Save what you write with ⌘S to find it here.</p>
        )}
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex items-baseline gap-3 px-5 pt-4 pb-2">
          <h1 className="truncate text-lg font-semibold text-ink-50">
            {open ? open.name : "SQL sandbox"}
            {unsaved && (
              <span className="ml-1 text-ink-500" title="Not saved">
                •
              </span>
            )}
          </h1>
          {profile && <span className="truncate text-xs text-ink-500">{profile.name}</span>}
          <div className="flex-1" />
          {naming !== null ? (
            <form
              className="flex items-center gap-1.5 text-xs"
              onSubmit={(e) => {
                e.preventDefault();
                if (naming.trim() !== "") saveAs(naming);
              }}
            >
              <input
                autoFocus
                value={naming}
                onChange={(e) => setNaming(e.target.value)}
                onKeyDown={(e) => e.key === "Escape" && setNaming(null)}
                placeholder="Name of the query"
                className="h-7 w-48 rounded-md border border-ink-700 bg-ink-900 px-2 text-ink-100 outline-none focus:border-brand-500"
              />
              <button
                type="submit"
                disabled={naming.trim() === ""}
                className="h-7 rounded-md bg-brand-600 px-2.5 font-medium text-white hover:bg-brand-500 disabled:opacity-40"
              >
                Save
              </button>
              <button
                type="button"
                onClick={() => setNaming(null)}
                className="h-7 rounded-md px-2 text-ink-300 hover:bg-ink-800"
              >
                Cancel
              </button>
            </form>
          ) : (
            <div className="flex items-center gap-1 text-xs">
              {open && (
                <button
                  onClick={() => setNaming(open.name)}
                  className="rounded px-2 py-0.5 text-ink-300 hover:bg-ink-800"
                >
                  Save as…
                </button>
              )}
              <button
                onClick={save}
                disabled={draft.trim() === "" || (!!open && !unsaved)}
                title="⌘S"
                className="rounded px-2 py-0.5 text-ink-300 hover:bg-ink-800 disabled:opacity-40"
              >
                {open ? "Save" : "Save as query…"}
              </button>
            </div>
          )}
        </header>
        {saveError && <p className="mx-5 mb-2 text-xs text-danger-300">{saveError}</p>}

        <div className="flex flex-col gap-1.5 border-b border-ink-800 px-5 pb-2">
          <div ref={editorHeight.ref}>
            <CodeMirror
              key={openId ?? ""}
              value={draft}
              onChange={edit}
              onCreateEditor={(editor) => (view.current = editor)}
              extensions={extensions}
              theme={sqlEditorTheme}
              placeholder="Write any SQL. ⌘↵ runs the statement under the cursor, ⇧⌘↵ runs everything."
              basicSetup={{ lineNumbers: true, foldGutter: false, highlightActiveLine: false }}
              {...editorSize(editorHeight.height, "7rem", "40vh")}
              autoFocus
            />
          </div>
          {editorHeight.handle}
          <div className="flex items-center gap-2 text-xs">
            <span className={`flex-1 ${formatError ? "text-danger-300" : "text-ink-500"}`}>
              {formatError
                ? `Could not format: ${formatError}`
                : "⌘↵ runs the statement under the cursor or the selection, ⇧⌘↵ runs everything. Statements commit as they run, all together: if one fails, none of them is kept."}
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
              onClick={() => void execute(true)}
              disabled={draft.trim() === "" || run.status === "running"}
              title="⇧⌘↵"
              className="rounded px-2 py-0.5 text-ink-300 hover:bg-ink-800 disabled:opacity-40"
            >
              Run all
            </button>
            <button
              onClick={() => void execute(false)}
              disabled={draft.trim() === "" || run.status === "running"}
              title="⌘↵"
              className="rounded bg-brand-600 px-2 py-0.5 font-medium text-white hover:bg-brand-500 disabled:opacity-40"
            >
              Run statement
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
              <p className="flex h-full items-center justify-center text-xs text-ink-500">
                Results show here.
              </p>
            )}
            {run.status === "done" && !shown && (
              <p className="flex h-full items-center justify-center text-xs text-ink-500">Nothing to run.</p>
            )}
            {shown && shown.columns === null && (
              <p className="flex h-full items-center justify-center text-xs text-ink-400">
                {resultLabel(shown)}
              </p>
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
    </div>
  );
}

function QueryItem({
  name,
  hint,
  active,
  unsaved,
  onOpen,
  onDelete,
}: {
  name: string;
  hint?: string;
  active: boolean;
  unsaved?: boolean;
  onOpen: () => void;
  onDelete?: () => void;
}) {
  return (
    <div className="group flex items-center">
      <button
        onClick={onOpen}
        title={hint ?? name}
        className={`flex h-7 min-w-0 flex-1 items-center gap-1 rounded-md px-2 text-left ${
          active ? "bg-brand-900 font-medium text-ink-50" : "text-ink-300 hover:bg-ink-800"
        }`}
      >
        <span className={`truncate ${hint ? "italic" : ""}`}>{name}</span>
        {unsaved && <span className="text-ink-500">•</span>}
      </button>
      {onDelete && (
        <button
          title="Delete query"
          onClick={onDelete}
          className="invisible px-1.5 text-ink-500 group-hover:visible hover:text-danger-400"
        >
          ×
        </button>
      )}
    </div>
  );
}
