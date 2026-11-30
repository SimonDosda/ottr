import { useEffect, useRef, useState } from "react";
import {
  commands,
  type ColumnInfo,
  type ColumnRef,
  type ColumnWidth,
  type Filter,
  type ForeignKey,
  type SavedView,
  type Sort,
  type TableColumn,
  type TablePage,
} from "../../bindings";
import { useExplorer, type SelectedTable } from "../../stores/explorer";
import { OtterLoader } from "../layout/OtterLoader";
import {
  isColumn,
  ResultGrid,
  samePath,
  startsWith,
  type GridColumn,
} from "../results/ResultGrid";
import { arrange } from "./columnLayout";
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

/** The part of each row that comes from one table: the table itself, or one expansion. */
type Segment = {
  path: string[];
  start: number;
  columns: ColumnInfo[];
  /** Foreign keys of the segment's table. */
  foreignKeys: ForeignKey[];
  /** The foreign key this segment was expanded from. */
  expandedFrom?: ForeignKey;
};

function segments(page: TablePage): Segment[] {
  const segment = (start: number, fields: Omit<Segment, "start">): Segment => ({
    ...fields,
    start,
  });
  let start = page.columns.length;
  return [
    segment(0, {
      path: [],
      columns: page.columns,
      foreignKeys: page.foreignKeys,
    }),
    ...page.expansions.map((expansion) => {
      const joined = segment(start, {
        path: expansion.path,
        columns: expansion.columns,
        foreignKeys: expansion.foreignKeys,
        expandedFrom: expansion.foreignKey,
      });
      start += expansion.columns.length;
      return joined;
    }),
  ];
}

function isChild(child: Segment, parent: Segment) {
  return child.path.length === parent.path.length + 1 && startsWith(child.path, parent.path);
}

/** Each expansion's columns go right after the last column of its foreign key. */
function gridColumns(page: TablePage): GridColumn[] {
  const all = segments(page);
  const place = (segment: Segment): GridColumn[] => {
    const position = new Map(segment.columns.map((c, i) => [c.name, i]));
    const after = (fk: ForeignKey) => Math.max(...fk.columns.map((c) => position.get(c)!));
    const children = all.filter((s) => isChild(s, segment));
    return segment.columns.flatMap((info, i) => [
      {
        info,
        index: segment.start + i,
        path: segment.path,
        expandedFrom: segment.expandedFrom,
        foreignKeys: segment.foreignKeys.filter((fk) => fk.columns.includes(info.name)),
      },
      ...children.filter((child) => after(child.expandedFrom!) === i).flatMap(place),
    ]);
  };
  return place(all[0]);
}

/** The table with all its columns, ordered by its primary key so pages and edited rows stay put. */
function tableSql(table: SelectedTable, columns: TableColumn[]) {
  const key = columns.filter((c) => c.isPrimaryKey).map((c) => sqlEdits.quoteIdent(c.name));
  const from = `${sqlEdits.quoteIdent(table.schema)}.${sqlEdits.quoteIdent(table.name)}`;
  const list = columns.map((c) => sqlEdits.quoteIdent(c.name)).join(",\n  ");
  return `SELECT\n  ${list}\nFROM ${from}${key.length > 0 ? `\nORDER BY ${key.join(", ")}` : ""}`;
}

/**
 * The SQL a view saved with filters, sort, expansions and column layout instead of SQL stands
 * for, as the backend builds it from them.
 */
async function savedLayoutSql(table: SelectedTable) {
  const view = table.view;
  const page = await commands.fetchTablePage(table.connectionId, table.schema, table.name, {
    filters: view?.filters ?? [],
    sort: view?.sort ?? null,
    expand: view?.expand ?? [],
    sql: null,
    offset: 0,
    limit: 1,
  });
  const shown = arrange(gridColumns(page), view?.order ?? []).filter(
    (c) => !(view?.hidden ?? []).some((h) => isColumn(h, c)),
  );
  return `SELECT\n  ${shown.map((c) => page.select[c.index]).join(",\n  ")}\n${page.from}`;
}

const hasSavedLayout = (view: SavedView | undefined) =>
  !!view &&
  (view.filters.length > 0 ||
    view.sort !== null ||
    view.expand.length > 0 ||
    (view.order ?? []).length > 0 ||
    (view.hidden ?? []).length > 0);

/** The SQL a table or a view without its own SQL opens with. */
async function startingSql(
  table: SelectedTable,
  loadColumns: (connectionId: string) => Promise<void>,
) {
  if (!hasSavedLayout(table.view)) {
    await loadColumns(table.connectionId);
    const columns = (useExplorer.getState().columns[table.connectionId] ?? []).filter(
      (c) => c.schema === table.schema && c.table === table.name,
    );
    if (columns.length > 0) return tableSql(table, columns);
  }
  return savedLayoutSql(table);
}

/**
 * The SQL is the only description of what the grid shows: its tools (sort, filters, moving and
 * hiding columns, expanding foreign keys) edit it, and its markers are read back from it.
 */
export function TableView({ table }: { table: SelectedTable }) {
  const [offset, setOffset] = useState(0);
  /** Columns of expansions saved on top of a view's SQL, which aren't in the SQL itself. */
  const [hidden, setHidden] = useState<ColumnRef[]>(
    table.view?.sql ? (table.view.hidden ?? []) : [],
  );
  const [widths, setWidths] = useState<ColumnWidth[]>(table.view?.widths ?? []);
  /** Missing while the SQL a table opens with is worked out. */
  const [sql, setSql] = useState<string | null>(table.view?.sql ?? null);
  /** Foreign keys expanded on top of the SQL by views saved before expansions were joins. */
  const [sqlExpand, setSqlExpand] = useState<string[][]>(table.view?.sqlExpand ?? []);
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
        .fetchTablePage(table.connectionId, table.schema, table.name, {
          filters: [],
          sort: null,
          expand: sqlExpand,
          sql,
          offset,
          limit: PAGE_SIZE,
        })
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
  }, [table, sqlExpand, sql, offset, reloadKey]);

  const saveAsView = (name: string, asNew: boolean) =>
    saveView({
      id: asNew || !table.view ? crypto.randomUUID() : table.view.id,
      connectionId: table.connectionId,
      name,
      schema: table.schema,
      table: table.name,
      filters: [],
      sort: null,
      expand: [],
      hidden,
      order: [],
      widths,
      sql,
      sqlExpand,
    });

  const page = load.status === "error" ? null : load.page;
  const rowCount = page?.rows.length ?? 0;
  const names = page?.columns.map((c) => c.name) ?? [];
  const isOwnColumn = (column: GridColumn) => column.path.length === 0;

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

  const sqlJoins =
    sql !== null && page ? joinedKeys(sql, names, page.foreignKeys).map((name) => [name]) : [];

  /** Expanding a foreign key joins its table in the SQL; collapsing removes it. */
  const toggleJoin = async (name: string) => {
    const key = page?.foreignKeys.find((fk) => fk.name === name);
    if (!key) return;
    if (sqlJoins.some(([joinedName]) => joinedName === name)) {
      editSql((text) => removeJoin(text, names, key), { changesColumns: true });
      return;
    }
    if (!columnCache) await loadColumns(table.connectionId);
    const cache = useExplorer.getState().columns[table.connectionId] ?? [];
    const tableColumns: TableColumns = (schema, name) => {
      const found = cache.filter((c) => c.schema === schema && c.table === name);
      return found.length > 0 ? found.map((c) => c.name) : undefined;
    };
    editSql((text) => addJoin(text, names, key, tableColumns), { changesColumns: true });
  };

  /** Expansions saved on top of the SQL toggle as before, and their columns are only hidden. */
  const toggleExpand = (path: string[]) => {
    const saved = sqlExpand.some((p) => samePath(p, path));
    if (path.length === 1 && !saved) {
      void toggleJoin(path[0]);
      return;
    }
    if (!saved) {
      setSqlExpand([...sqlExpand, path]);
      return;
    }
    const inside = (target: { path?: string[] }) => startsWith(target.path ?? [], path);
    setSqlExpand(sqlExpand.filter((p) => !startsWith(p, path)));
    setHidden(hidden.filter((h) => !inside(h)));
    setWidths(widths.filter((w) => !inside(w)));
  };

  /** A column of the SQL is removed from it; dropping it also drops expansions through it. */
  const hideColumn = (column: GridColumn) => {
    if (!isOwnColumn(column)) {
      setHidden([...hidden, { column: column.info.name, path: column.path }]);
      return;
    }
    if (sql === null) return;
    const text = attempt(() => sqlEdits.columnText(sql, names, column.index));
    const edited =
      text !== null &&
      editSql((t) => sqlEdits.removeColumn(t, names, column.index), { changesColumns: true });
    if (!edited) return;
    setRemoved([...removed, { ref: { column: column.info.name, path: [] }, text }]);
    const throughColumn = column.foreignKeys.map((fk) => fk.name);
    setSqlExpand(sqlExpand.filter((path) => !throughColumn.includes(path[0])));
  };

  const addBack = (columns: { text: string }[]) =>
    editSql(
      (text) => columns.reduce((edited, c) => sqlEdits.addColumn(edited, names, c.text), text),
      { changesColumns: true },
    );

  const showColumn = (column: ColumnRef) => {
    const wasRemoved = removed.find((r) => r.ref === column);
    if (wasRemoved) {
      if (!addBack([wasRemoved])) return;
      setRemoved(removed.filter((r) => r !== wasRemoved));
    } else {
      setHidden(hidden.filter((h) => h !== column));
    }
    if (hidden.length + removed.length === 1) setShowingHidden(false);
  };

  const showAllColumns = () => {
    if (removed.length > 0 && !addBack(removed)) return;
    setRemoved([]);
    setHidden([]);
    setShowingHidden(false);
  };

  const hiddenColumns = [...hidden, ...removed.map((r) => r.ref)];

  const targets = page && pageSql ? editTargets(pageSql, names, page.origins) : [];

  /** The SQL's own columns are edited in the table they come from, when its key is shown. */
  const visibleColumns = columns
    .filter((c) => !hidden.some((h) => isColumn(h, c)))
    .map((c) => ({
      ...c,
      width: widths.find((w) => isColumn(w, c))?.width,
      rowKey: isOwnColumn(c) ? targets[c.index]?.key : undefined,
    }));

  /** Columns are moved in the SELECT list. */
  const changeOrder = (column: GridColumn, target: GridColumn, before: boolean) => {
    if (!isOwnColumn(column) || !isOwnColumn(target)) return;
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

  const columnLabel = (target: { column: string; path?: string[] }) => {
    const fk = columns.find((c) => isColumn(target, c))?.expandedFrom;
    return fk ? `${fk.referencedTable}.${target.column}` : target.column;
  };

  /**
   * Running the query unchanged only reloads. Running new SQL drops the expansions saved on top
   * of the previous one, whose foreign keys it may no longer have.
   */
  const runSql = (text: string) => {
    if (text.trim() === sql?.trim()) {
      setReloadKey((k) => k + 1);
      return;
    }
    setSql(text);
    setSqlExpand([]);
    setRemoved([]);
    setColumnsChanging(true);
    setOffset(0);
    setReloadKey((k) => k + 1);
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
            Sorted by {columnLabel(sort)} {sort.descending ? "↓" : "↑"} ×
          </button>
        )}
        {filters.length > 0 && (
          <button
            onClick={() => filterBy([])}
            title={filters.map(columnLabel).join(", ")}
            className="shrink-0 rounded bg-brand-950 px-2 py-0.5 text-xs text-brand-300 hover:bg-brand-900"
          >
            {filters.length === 1 ? "1 filter" : `${filters.length} filters`} ×
          </button>
        )}
        {hiddenColumns.length > 0 && (
          <div className="relative shrink-0" onMouseDown={(e) => e.stopPropagation()}>
            <button
              onClick={() => setShowingHidden((open) => !open)}
              className="rounded bg-ink-800 px-2 py-0.5 text-xs text-ink-300 hover:bg-ink-700"
            >
              {hiddenColumns.length === 1
                ? "1 hidden column"
                : `${hiddenColumns.length} hidden columns`}{" "}
              ▾
            </button>
            {showingHidden && (
              <HiddenColumnsPopover
                hidden={hiddenColumns}
                label={columnLabel}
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
            canSortAndFilter={isOwnColumn}
            onCellEdit={load.status === "ready" ? editSqlCell : undefined}
            expanded={[...sqlExpand, ...sqlJoins]}
            onToggleExpand={toggleExpand}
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
