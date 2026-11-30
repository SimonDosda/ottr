import { useEffect, useRef, useState } from "react";
import {
  commands,
  type ColumnRef,
  type ColumnWidth,
  type Filter,
  type SavedView,
  type Sort,
  type TableColumn,
  type TablePage,
} from "../../bindings";
import { useExplorer, type SelectedTable } from "../../stores/explorer";
import { OtterLoader } from "../layout/OtterLoader";
import { isColumn, ResultGrid, type GridColumn } from "../results/ResultGrid";
import { HiddenColumnsPopover } from "./HiddenColumnsPopover";
import { SaveViewPopover } from "./SaveViewPopover";
import { SqlPanel } from "./SqlPanel";
import * as sqlEdits from "./sqlEdits";
import {
  addJoin,
  editTargets,
  joinedKeys,
  removeJoin,
  type EditTarget,
  type TableColumns,
} from "./sqlJoins";

const PAGE_SIZE = 50;

/** How long typing in a filter waits before the query runs. */
const LIVE_DELAY = 400;

type Load =
  | { status: "loading"; page: TablePage | null }
  | { status: "ready"; page: TablePage }
  | { status: "error"; error: string };

type LoadColumns = (connectionId: string) => Promise<void>;

/** A column is marked as a key when it is part of the primary key of the table it comes from. */
function gridColumns(page: TablePage): GridColumn[] {
  return page.columns.map((info, index) => ({
    info: {
      ...info,
      isPrimaryKey: !!page.origins[index]?.primaryKey.includes(page.origins[index].column),
    },
    index,
    path: [],
    foreignKeys: page.foreignKeys.filter((fk) => fk.columns.includes(info.name)),
  }));
}

const tableColumnsIn =
  (cache: TableColumn[]): TableColumns =>
  (schema, table) => {
    const found = cache.filter((c) => c.schema === schema && c.table === table);
    return found.length > 0 ? found.map((c) => c.name) : undefined;
  };

async function loadedColumns(connectionId: string, loadColumns: LoadColumns) {
  await loadColumns(connectionId);
  return useExplorer.getState().columns[connectionId] ?? [];
}

/** The table with all its columns, ordered by its primary key so pages and edited rows stay put. */
function tableSql(table: SelectedTable, columns: TableColumn[]) {
  const key = columns.filter((c) => c.isPrimaryKey).map((c) => sqlEdits.quoteIdent(c.name));
  const from = `${sqlEdits.quoteIdent(table.schema)}.${sqlEdits.quoteIdent(table.name)}`;
  const list = columns.map((c) => sqlEdits.quoteIdent(c.name)).join(",\n  ");
  return `SELECT\n  ${list}\nFROM ${from}${key.length > 0 ? `\nORDER BY ${key.join(", ")}` : ""}`;
}

const hasSavedLayout = (view: SavedView) =>
  (view.filters ?? []).length > 0 ||
  !!view.sort ||
  (view.expand ?? []).length > 0 ||
  (view.order ?? []).length > 0 ||
  (view.hidden ?? []).length > 0;

/** Foreign keys a view expanded on top of its SQL become joins in it, parents first. */
async function withSavedExpansions(
  table: SelectedTable,
  sql: string,
  paths: string[][],
  loadColumns: LoadColumns,
) {
  const tableColumns = tableColumnsIn(await loadedColumns(table.connectionId, loadColumns));
  let text = sql;
  for (const path of paths) {
    const page = await commands.fetchTablePage(table.connectionId, {
      sql: text,
      offset: 0,
      limit: 1,
    });
    const names = page.columns.map((c) => c.name);
    const key = page.foreignKeys.find((fk) => fk.name === path[path.length - 1]);
    if (key) text = addJoin(text, names, key, tableColumns);
  }
  return text;
}

/**
 * The SQL a table or view opens with. Views saved before views were SQL are turned into the SQL
 * their layout stood for.
 */
async function startingSql(table: SelectedTable, loadColumns: LoadColumns) {
  const { view } = table;
  if (view?.sql) {
    const paths = view.sqlExpand ?? [];
    return paths.length > 0 ? withSavedExpansions(table, view.sql, paths, loadColumns) : view.sql;
  }
  if (view && hasSavedLayout(view))
    return commands.savedLayoutSql(table.connectionId, table.schema, table.name, {
      filters: view.filters ?? [],
      sort: view.sort ?? null,
      expand: view.expand ?? [],
      hidden: view.hidden ?? [],
      order: view.order ?? [],
    });
  const columns = (await loadedColumns(table.connectionId, loadColumns)).filter(
    (c) => c.schema === table.schema && c.table === table.name,
  );
  if (columns.length > 0) return tableSql(table, columns);
  return `SELECT *\nFROM ${sqlEdits.quoteIdent(table.schema)}.${sqlEdits.quoteIdent(table.name)}`;
}

/**
 * The SQL is the only description of what the grid shows: its tools (sort, filters, moving and
 * hiding columns, expanding foreign keys) edit it, and its markers are read back from it.
 */
export function TableView({ table }: { table: SelectedTable }) {
  const [offset, setOffset] = useState(0);
  const [widths, setWidths] = useState<ColumnWidth[]>(table.view?.widths ?? []);
  /** Missing while the SQL the table or view opens with is worked out. */
  const [sql, setSql] = useState<string | null>(null);
  const [showingSql, setShowingSql] = useState(!!table.view?.sql);
  const [savingView, setSavingView] = useState(false);
  const [showingHidden, setShowingHidden] = useState(false);
  const saveView = useExplorer((s) => s.saveView);
  const columnCache = useExplorer((s) => s.columns[table.connectionId]);
  const loadColumns = useExplorer((s) => s.loadColumns);
  const [columns, setColumns] = useState<GridColumn[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const [load, setLoad] = useState<Load>({ status: "loading", page: null });
  /** The next query waits for typing to pause. */
  const live = useRef(false);
  /** An edit changed the query's columns: until it runs, columns can't be matched to the SQL. */
  const [columnsChanging, setColumnsChanging] = useState(false);
  /** Columns removed from the SQL with the grid, as they were written, to add them back. */
  const [removed, setRemoved] = useState<{ ref: ColumnRef; text: string }[]>([]);
  const [editError, setEditError] = useState<string | null>(null);
  /** The SQL the shown page was read with, which its columns match. */
  const [pageSql, setPageSql] = useState<string | null>(null);

  useEffect(() => {
    if (!columnCache) void loadColumns(table.connectionId);
  }, [columnCache, loadColumns, table.connectionId]);

  useEffect(() => {
    if (sql !== null) return;
    let stale = false;
    startingSql(table, loadColumns)
      .then((text) => !stale && setSql(text))
      .catch((e) => !stale && setLoad({ status: "error", error: String(e) }));
    return () => {
      stale = true;
    };
  }, [table, sql, loadColumns]);

  useEffect(() => {
    if (sql === null) return;
    let stale = false;
    setLoad((prev) => ({ status: "loading", page: prev.status === "error" ? null : prev.page }));
    const run = () =>
      commands
        .fetchTablePage(table.connectionId, { sql, offset, limit: PAGE_SIZE })
        .then((page) => {
          if (stale) return;
          setLoad({ status: "ready", page });
          setColumns(gridColumns(page));
          setPageSql(sql);
        })
        .catch((e) => !stale && setLoad({ status: "error", error: String(e) }))
        .finally(() => !stale && setColumnsChanging(false));
    const timer = setTimeout(run, live.current ? LIVE_DELAY : 0);
    live.current = false;
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [table, sql, offset, reloadKey]);

  const saveAsView = (name: string, asNew: boolean) =>
    saveView({
      id: asNew || !table.view ? crypto.randomUUID() : table.view.id,
      connectionId: table.connectionId,
      name,
      schema: table.schema,
      table: table.name,
      widths,
      sql,
    });

  const page = load.status === "error" ? null : load.page;
  const rowCount = page?.rows.length ?? 0;
  const names = page?.columns.map((c) => c.name) ?? [];

  const attempt = <T,>(edit: () => T): T | null => {
    try {
      const result = edit();
      setEditError(null);
      return result;
    } catch (e) {
      setEditError(e instanceof Error ? e.message : String(e));
      return null;
    }
  };

  /** Applies an edit the grid's tools make to the SQL, and runs it. */
  const editSql = (
    edit: (text: string) => string,
    { changesColumns = false, isLive = false } = {},
  ) => {
    if (sql === null || !page || columnsChanging) return false;
    const next = attempt(() => edit(sql));
    if (next === null || next === sql) return false;
    live.current = isLive;
    setSql(next);
    if (changesColumns) setColumnsChanging(true);
    else setOffset(0);
    return true;
  };

  const sort = ((): Sort | null => {
    const read = sql !== null && page ? sqlEdits.readSort(sql, names) : null;
    return read && { column: names[read.index], path: [], descending: read.descending };
  })();

  const filters: Filter[] =
    sql !== null && page
      ? sqlEdits
          .readFilters(sql, names)
          .map(({ index, filter }) => ({ column: names[index], path: [], ...filter }))
      : [];

  const sortBy = (next: Sort | null) => {
    const target = next ?? sort;
    if (!target) return;
    const index = names.indexOf(target.column);
    editSql((text) => sqlEdits.setSort(text, names, index, next ? next.descending : null));
  };

  const filterBy = (next: Filter[], isLive = false) => {
    const changed = [...new Set([...filters, ...next].map((f) => f.column))].filter((name) => {
      const before = filters.find((f) => f.column === name);
      const after = next.find((f) => f.column === name);
      return before?.operator !== after?.operator || before?.value !== after?.value;
    });
    editSql(
      (text) =>
        changed.reduce((edited, name) => {
          const after = next.find((f) => f.column === name);
          const filter = after ? { operator: after.operator, value: after.value } : null;
          return sqlEdits.setFilter(edited, names, names.indexOf(name), filter);
        }, text),
      { isLive },
    );
  };

  const joined =
    sql !== null && page ? joinedKeys(sql, names, page.foreignKeys).map((name) => [name]) : [];

  /** Expanding a foreign key joins its table in the SQL; collapsing removes it. */
  const toggleJoin = async ([name]: string[]) => {
    const key = page?.foreignKeys.find((fk) => fk.name === name);
    if (!key) return;
    if (joined.some(([joinedName]) => joinedName === name)) {
      editSql((text) => removeJoin(text, names, key), { changesColumns: true });
      return;
    }
    const tableColumns = tableColumnsIn(await loadedColumns(table.connectionId, loadColumns));
    editSql((text) => addJoin(text, names, key, tableColumns), { changesColumns: true });
  };

  const hideColumn = (column: GridColumn) => {
    if (sql === null) return;
    const text = attempt(() => sqlEdits.columnText(sql, names, column.index));
    const edited =
      text !== null &&
      editSql((t) => sqlEdits.removeColumn(t, names, column.index), { changesColumns: true });
    if (edited) setRemoved([...removed, { ref: { column: column.info.name, path: [] }, text }]);
  };

  const addBack = (columns: { text: string }[]) =>
    editSql(
      (text) => columns.reduce((edited, c) => sqlEdits.addColumn(edited, names, c.text), text),
      { changesColumns: true },
    );

  const showColumn = (column: ColumnRef) => {
    const wasRemoved = removed.find((r) => r.ref === column);
    if (!wasRemoved || !addBack([wasRemoved])) return;
    setRemoved(removed.filter((r) => r !== wasRemoved));
    if (removed.length === 1) setShowingHidden(false);
  };

  const showAllColumns = () => {
    if (!addBack(removed)) return;
    setRemoved([]);
    setShowingHidden(false);
  };

  const targets = page && pageSql ? editTargets(pageSql, names, page.origins) : [];

  /** Cells are edited in the table they come from, when its key is shown. */
  const visibleColumns = columns.map((c) => ({
    ...c,
    width: widths.find((w) => isColumn(w, c))?.width,
    rowKey: targets[c.index]?.key,
  }));

  /** Columns are moved in the SELECT list. */
  const changeOrder = (column: GridColumn, target: GridColumn, before: boolean) => {
    const others = names.map((_, i) => i).filter((i) => i !== column.index);
    const to = others.indexOf(target.index) + (before ? 0 : 1);
    editSql((text) => sqlEdits.moveColumn(text, names, column.index, to), {
      changesColumns: true,
    });
  };

  const resizeColumn = (column: GridColumn, width: number | null) =>
    setWidths([
      ...widths.filter((w) => !isColumn(w, column)),
      ...(width === null ? [] : [{ column: column.info.name, path: column.path, width }]),
    ]);

  /** Running the query unchanged only reloads. */
  const runSql = (text: string) => {
    if (text.trim() === sql?.trim()) {
      setReloadKey((k) => k + 1);
      return;
    }
    setSql(text);
    setRemoved([]);
    setColumnsChanging(true);
    setOffset(0);
  };

  const resetSql = () =>
    startingSql({ ...table, view: undefined }, loadColumns).then(runSql, (e) =>
      setEditError(String(e)),
    );

  /**
   * Updates the table row the cell comes from, then that row's values wherever the page shows it:
   * a joined row often appears on many rows. A key change reloads the page instead.
   */
  const editSqlCell = async (rowIndex: number, column: GridColumn, value: string | null) => {
    const target = targets[column.index];
    if (load.status !== "ready" || !target) return;
    const { page } = load;
    const keyValues = target.key.map((k) => page.rows[rowIndex][k.index]);
    const updated = await commands.updateCell(table.connectionId, target.schema, target.table, {
      key: target.key.map((k, i) => ({ column: k.column, value: keyValues[i] ?? "" })),
      column: target.column,
      value,
    });
    const tableColumns = (columnCache ?? [])
      .filter((c) => c.schema === target.schema && c.table === target.table)
      .map((c) => c.name);
    if (target.primaryKey.includes(target.column) || tableColumns.length !== updated.length) {
      setReloadKey((k) => k + 1);
      return;
    }
    const isEditedRow = (other: EditTarget, row: (string | null)[]) =>
      other.schema === target.schema &&
      other.table === target.table &&
      other.key.every((k, i) => row[k.index] === keyValues[i]);
    const replace = (row: (string | null)[]) =>
      row.map((cell, j) => {
        const other = targets[j];
        return other && isEditedRow(other, row)
          ? updated[tableColumns.indexOf(other.column)]
          : cell;
      });
    setLoad((prev) =>
      prev.status === "ready"
        ? { ...prev, page: { ...prev.page, rows: prev.page.rows.map(replace) } }
        : prev,
    );
  };

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <header className="relative flex items-center gap-3 border-b border-ink-800 px-4 py-2">
        {load.status === "loading" && (
          <div className="pointer-events-none absolute inset-x-0 -bottom-px h-0.5 overflow-hidden">
            <div className="h-full w-1/3 animate-loading-bar bg-brand-500" />
          </div>
        )}
        <h1
          className="truncate font-medium text-ink-100"
          title={table.view && `${table.schema}.${table.name}`}
        >
          {table.view ? (
            table.view.name
          ) : (
            <>
              <span className="text-ink-500">{table.schema}.</span>
              {table.name}
            </>
          )}
        </h1>
        {sort && (
          <button
            onClick={() => sortBy(null)}
            title="Clear sort"
            className="shrink-0 rounded bg-ink-800 px-2 py-0.5 text-xs text-ink-300 hover:bg-ink-700"
          >
            Sorted by {sort.column} {sort.descending ? "↓" : "↑"} ×
          </button>
        )}
        {filters.length > 0 && (
          <button
            onClick={() => filterBy([])}
            title={filters.map((f) => f.column).join(", ")}
            className="shrink-0 rounded bg-brand-950 px-2 py-0.5 text-xs text-brand-300 hover:bg-brand-900"
          >
            {filters.length === 1 ? "1 filter" : `${filters.length} filters`} ×
          </button>
        )}
        {removed.length > 0 && (
          <div className="relative shrink-0" onMouseDown={(e) => e.stopPropagation()}>
            <button
              onClick={() => setShowingHidden((open) => !open)}
              className="rounded bg-ink-800 px-2 py-0.5 text-xs text-ink-300 hover:bg-ink-700"
            >
              {removed.length === 1 ? "1 hidden column" : `${removed.length} hidden columns`} ▾
            </button>
            {showingHidden && (
              <HiddenColumnsPopover
                hidden={removed.map((r) => r.ref)}
                label={(column) => column.column}
                onShow={showColumn}
                onShowAll={showAllColumns}
                onClose={() => setShowingHidden(false)}
              />
            )}
          </div>
        )}
        <div className="flex-1" />
        {page && (
          <span className="text-xs text-ink-400 tabular-nums">
            {rowCount === 0 ? "No rows" : `Rows ${offset + 1}–${offset + rowCount}`}
          </span>
        )}
        <ToolbarButton
          onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}
          disabled={offset === 0 || load.status === "loading"}
        >
          ‹ Prev
        </ToolbarButton>
        <ToolbarButton
          onClick={() => setOffset((o) => o + PAGE_SIZE)}
          disabled={!page?.hasMore || load.status === "loading"}
        >
          Next ›
        </ToolbarButton>
        <ToolbarButton onClick={() => setReloadKey((k) => k + 1)} disabled={load.status === "loading"}>
          ↻
        </ToolbarButton>
        <ToolbarButton onClick={() => setShowingSql((open) => !open)}>
          {showingSql ? "Hide SQL" : "SQL"}
        </ToolbarButton>
        <div className="relative" onMouseDown={(e) => e.stopPropagation()}>
          <ToolbarButton onClick={() => setSavingView((open) => !open)}>
            {table.view ? "Save view…" : "Save as view…"}
          </ToolbarButton>
          {savingView && (
            <SaveViewPopover
              current={table.view}
              onSave={saveAsView}
              onClose={() => setSavingView(false)}
            />
          )}
        </div>
      </header>

      {showingSql && sql !== null && (
        <SqlPanel connectionId={table.connectionId} sql={sql} onRun={runSql} onReset={resetSql} />
      )}

      {editError && (
        <p className="mx-4 mt-3 rounded bg-danger-950 px-3 py-2 text-xs text-danger-300">
          Could not edit the SQL: {editError}
        </p>
      )}

      {load.status === "error" && (
        <p className="mx-4 mt-3 rounded bg-danger-950 px-3 py-2 text-xs whitespace-pre-wrap text-danger-300">
          {load.error}
        </p>
      )}

      <div
        className={`flex-1 overflow-auto transition-opacity ${load.status === "loading" && page ? "opacity-60 delay-200" : ""}`}
      >
        {load.status === "loading" && !page && (
          <div className="flex h-full animate-[loading-bar-in_150ms_200ms_both] flex-col items-center justify-center gap-2 text-xs text-ink-400">
            <OtterLoader className="size-32" />
            Running query…
          </div>
        )}
        {visibleColumns.length > 0 && (
          <ResultGrid
            columns={visibleColumns}
            rows={page?.rows ?? []}
            firstRowNumber={offset + 1}
            sort={sort}
            onSortChange={sortBy}
            filters={filters}
            onFiltersChange={filterBy}
            onCellEdit={load.status === "ready" ? editSqlCell : undefined}
            expanded={joined}
            onToggleExpand={toggleJoin}
            onHideColumn={hideColumn}
            onMoveColumn={changeOrder}
            onResizeColumn={resizeColumn}
          />
        )}
      </div>
    </div>
  );
}

function ToolbarButton({
  onClick,
  disabled,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  children: string;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="rounded border border-ink-700 px-2 py-0.5 text-xs hover:bg-ink-800 disabled:opacity-40"
    >
      {children}
    </button>
  );
}
