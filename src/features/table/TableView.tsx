import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  commands,
  type ColumnInfo,
  type ColumnRef,
  type ColumnValue_Deserialize,
  type ColumnWidth,
  type Filter,
  type FilterOperator,
  type SavedView,
  type Sort,
  type TableColumn,
  type TablePage,
} from "../../bindings";
import { useConnections } from "../../stores/connections";
import { useExplorer, type SelectedTable } from "../../stores/explorer";
import { OtterLoader } from "../layout/OtterLoader";
import { ArrowDownIcon, CloseIcon, CodeIcon, FunnelIcon, PlusIcon, ReloadIcon, TrashIcon } from "../results/icons";
import { isColumn, ResultGrid, type GridColumn, type SelectMode } from "../results/ResultGrid";
import { NewRowForm } from "../results/NewRowForm";
import { RowInspector } from "../results/RowInspector";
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

const operatorLabel: Record<FilterOperator, string> = {
  equals: "=",
  notEquals: "≠",
  lessThan: "<",
  lessOrEqual: "≤",
  greaterThan: ">",
  greaterOrEqual: "≥",
  contains: "contains",
  isNull: "is null",
  isNotNull: "is not null",
};

function filterLabel(filter: Filter) {
  const operator = operatorLabel[filter.operator];
  const hasValue = filter.operator !== "isNull" && filter.operator !== "isNotNull";
  return hasValue ? `${filter.column} ${operator} ${filter.value}` : `${filter.column} ${operator}`;
}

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
  const [selectedRows, setSelectedRows] = useState<number[]>([]);
  /** The row a Shift-click selects from. */
  const selectionAnchor = useRef<number | null>(null);
  const [addingRow, setAddingRow] = useState(false);
  const connectionName = useConnections(
    (s) => s.profiles.find((p) => p.id === table.connectionId)?.name,
  );

  useEffect(() => {
    setSelectedRows([]);
    selectionAnchor.current = null;
  }, [sql, offset, reloadKey]);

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
  const visibleColumns = columns.map((c) => {
    const origin = page?.origins[c.index];
    return {
      ...c,
      width: widths.find((w) => isColumn(w, c))?.width,
      rowKey: targets[c.index]?.key,
      joined: !!origin && (origin.schema !== table.schema || origin.table !== table.name),
    };
  });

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

  /** Rows are added to and deleted from the table the grid is opened on. */
  const rowTarget = targets.find((t) => t?.schema === table.schema && t.table === table.name);

  const selected = page ? selectedRows.map((i) => page.rows[i]).filter((row) => !!row) : [];
  const canDelete =
    load.status === "ready" &&
    selected.length > 0 &&
    !!rowTarget &&
    selected.every((row) => rowTarget.key.every((k) => row[k.index] !== null));

  const deleteSelected = async () => {
    if (!rowTarget) return;
    await commands.deleteRows(
      table.connectionId,
      table.schema,
      table.name,
      selected.map((row) =>
        rowTarget.key.map((k) => ({ column: k.column, value: row[k.index] ?? "" })),
      ),
    );
    setReloadKey((k) => k + 1);
  };

  /** Enum labels are only known for columns the page shows. */
  const newRowColumns: ColumnInfo[] = (columnCache ?? [])
    .filter((c) => c.schema === table.schema && c.table === table.name)
    .map((c) => ({
      name: c.name,
      dataType: c.dataType,
      isPrimaryKey: c.isPrimaryKey,
      enumValues:
        page?.columns.find((_, i) => {
          const origin = page.origins[i];
          return (
            origin?.schema === table.schema &&
            origin.table === table.name &&
            origin.column === c.name
          );
        })?.enumValues ?? null,
    }));

  const insertRow = async (values: ColumnValue_Deserialize[]) => {
    await commands.insertRow(table.connectionId, table.schema, table.name, values);
    setAddingRow(false);
    setReloadKey((k) => k + 1);
  };

  const selectRow = (rowIndex: number, mode: SelectMode) => {
    setAddingRow(false);
    const anchor = selectionAnchor.current;
    if (mode === "range" && anchor !== null) {
      const [from, to] = anchor < rowIndex ? [anchor, rowIndex] : [rowIndex, anchor];
      setSelectedRows(Array.from({ length: to - from + 1 }, (_, i) => from + i));
      return;
    }
    selectionAnchor.current = rowIndex;
    if (mode !== "toggle") setSelectedRows([rowIndex]);
    else if (selectedRows.includes(rowIndex))
      setSelectedRows(selectedRows.filter((r) => r !== rowIndex));
    else setSelectedRows([...selectedRows, rowIndex]);
  };

  const startAddingRow = () => {
    setSelectedRows([]);
    setAddingRow(true);
  };

  const selectedRow = selectedRows.length === 1 ? selectedRows[0] : null;
  const inspected = selectedRow !== null ? page?.rows[selectedRow] : undefined;

  return (
    <div className="flex min-w-0 flex-1 flex-col">
      <header className="relative flex items-center gap-2 px-5 pt-4 pb-3">
        {load.status === "loading" && (
          <div className="pointer-events-none absolute inset-x-0 top-0 h-0.5 overflow-hidden">
            <div className="h-full w-1/3 animate-loading-bar bg-brand-500" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs text-ink-400">
            {connectionName} / {table.schema}
            {table.view && ` / ${table.name}`}
          </div>
          <h1 className="truncate text-xl font-semibold tracking-tight text-ink-50">
            {table.view ? table.view.name : table.name}
          </h1>
        </div>
        <ToolbarButton onClick={() => setShowingSql((open) => !open)} active={showingSql}>
          <CodeIcon />
          SQL
        </ToolbarButton>
        {newRowColumns.length > 0 && (
          <ToolbarButton onClick={startAddingRow} active={addingRow}>
            <PlusIcon />
            Add row
          </ToolbarButton>
        )}
        <ToolbarButton
          title="Reload"
          onClick={() => setReloadKey((k) => k + 1)}
          disabled={load.status === "loading"}
        >
          <ReloadIcon />
        </ToolbarButton>
        <div className="relative" onMouseDown={(e) => e.stopPropagation()}>
          <ToolbarButton onClick={() => setSavingView((open) => !open)} primary>
            {table.view ? "Save view" : "Save as view"}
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

      {(filters.length > 0 || sort || removed.length > 0) && (
        <div className="flex flex-wrap items-center gap-2 px-5 pb-3">
          {filters.map((filter) => (
            <Chip
              key={filter.column}
              icon={<FunnelIcon active />}
              removeTitle="Remove filter"
              onRemove={() => filterBy(filters.filter((f) => f !== filter))}
            >
              {filterLabel(filter)}
            </Chip>
          ))}
          {sort && (
            <Chip
              icon={<ArrowDownIcon className={`size-3 text-brand-400 ${sort.descending ? "" : "rotate-180"}`} />}
              removeTitle="Clear sort"
              onRemove={() => sortBy(null)}
            >
              {sort.column}
            </Chip>
          )}
          <div className="flex-1" />
          {removed.length > 0 && (
            <div className="relative" onMouseDown={(e) => e.stopPropagation()}>
              <button
                onClick={() => setShowingHidden((open) => !open)}
                className="flex h-7 items-center rounded-full border border-ink-800 px-3 text-xs text-ink-400 hover:bg-ink-800 hover:text-ink-100"
              >
                {removed.length === 1 ? "1 hidden column" : `${removed.length} hidden columns`}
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
        </div>
      )}

      {showingSql && sql !== null && (
        <SqlPanel connectionId={table.connectionId} sql={sql} onRun={runSql} onReset={resetSql} />
      )}

      {editError && (
        <p className="mx-5 mb-3 rounded bg-danger-950 px-3 py-2 text-xs text-danger-300">
          Could not edit the SQL: {editError}
        </p>
      )}

      {load.status === "error" && (
        <p className="mx-5 mb-3 rounded bg-danger-950 px-3 py-2 text-xs whitespace-pre-wrap text-danger-300">
          {load.error}
        </p>
      )}

      <div className="mx-5 flex min-h-0 flex-1 overflow-hidden rounded-lg border border-ink-800 bg-ink-900/40">
        <div
          className={`min-w-0 flex-1 overflow-auto transition-opacity ${load.status === "loading" && page ? "opacity-60 delay-200" : ""}`}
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
              selectedRows={selectedRows}
              onSelectRow={selectRow}
            />
          )}
        </div>
        {addingRow ? (
          <NewRowForm
            columns={newRowColumns}
            onInsert={insertRow}
            onClose={() => setAddingRow(false)}
          />
        ) : inspected && selectedRow !== null && (
          <RowInspector
            columns={visibleColumns}
            row={inspected}
            rowNumber={offset + selectedRow + 1}
            onCellEdit={
              load.status === "ready"
                ? (column, value) => editSqlCell(selectedRow, column, value)
                : undefined
            }
            onDelete={canDelete ? deleteSelected : undefined}
            onClose={() => setSelectedRows([])}
          />
        )}
      </div>

      <footer className="flex items-center gap-3 px-5 py-3 text-xs text-ink-400">
        {page && (
          <span className="tabular-nums">
            {rowCount === 0 ? "No rows" : `Rows ${offset + 1}–${offset + rowCount}`}
          </span>
        )}
        {selectedRows.length > 1 ? (
          <SelectionBar
            count={selectedRows.length}
            onDelete={canDelete ? deleteSelected : undefined}
            onClear={() => setSelectedRows([])}
          />
        ) : (
          page &&
          rowCount > 0 && (
            <span className="text-ink-500">
              · Click a row to inspect it, ⌘ or ⇧-click to select several, double-click a cell to
              edit it
            </span>
          )
        )}
        <div className="flex-1" />
        <ToolbarButton
          onClick={() => setOffset((o) => Math.max(0, o - PAGE_SIZE))}
          disabled={offset === 0 || load.status === "loading"}
        >
          ‹ Previous
        </ToolbarButton>
        <ToolbarButton
          onClick={() => setOffset((o) => o + PAGE_SIZE)}
          disabled={!page?.hasMore || load.status === "loading"}
        >
          Next ›
        </ToolbarButton>
      </footer>
    </div>
  );
}

function ToolbarButton({
  onClick,
  disabled,
  title,
  active,
  primary,
  children,
}: {
  onClick: () => void;
  disabled?: boolean;
  title?: string;
  active?: boolean;
  primary?: boolean;
  children: ReactNode;
}) {
  const look = primary
    ? "border-brand-600 bg-brand-600 text-white hover:bg-brand-500"
    : active
      ? "border-brand-700 bg-brand-950 text-brand-300"
      : "border-ink-800 bg-ink-900 text-ink-200 hover:bg-ink-800";
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={`flex h-8 items-center gap-1.5 rounded-lg border px-3 text-[13px] font-medium disabled:opacity-40 ${look}`}
    >
      {children}
    </button>
  );
}

function SelectionBar({
  count,
  onDelete,
  onClear,
}: {
  count: number;
  onDelete?: () => Promise<void>;
  onClear: () => void;
}) {
  const [deleting, setDeleting] = useState<"confirm" | "running" | null>(null);
  const [error, setError] = useState<string | null>(null);

  const confirm = async () => {
    if (!onDelete) return;
    setDeleting("running");
    setError(null);
    try {
      await onDelete();
    } catch (e) {
      setError(String(e));
      setDeleting(null);
    }
  };

  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="text-ink-200 tabular-nums">· {count} rows selected</span>
      {onDelete && deleting === null && (
        <button
          onClick={() => setDeleting("confirm")}
          className="flex items-center gap-1 rounded px-2 py-0.5 text-danger-300 hover:bg-danger-950"
        >
          <TrashIcon className="size-3" />
          Delete
        </button>
      )}
      {deleting !== null && (
        <button
          onClick={confirm}
          disabled={deleting === "running"}
          className="rounded bg-danger-950 px-2 py-0.5 font-medium text-danger-300 hover:text-danger-400 disabled:opacity-40"
        >
          {deleting === "running" ? "Deleting…" : `Delete ${count} rows`}
        </button>
      )}
      <button
        onClick={() => (deleting === "confirm" ? setDeleting(null) : onClear())}
        disabled={deleting === "running"}
        className="rounded px-2 py-0.5 text-ink-400 hover:bg-ink-800 disabled:opacity-40"
      >
        {deleting === "confirm" ? "Cancel" : "Clear selection"}
      </button>
      {error && <span className="truncate text-danger-300" title={error}>{error}</span>}
    </span>
  );
}

function Chip({
  icon,
  removeTitle,
  onRemove,
  children,
}: {
  icon: ReactNode;
  removeTitle: string;
  onRemove: () => void;
  children: string;
}) {
  return (
    <span className="flex h-7 items-center gap-1.5 rounded-full border border-ink-800 bg-ink-900 pr-1 pl-2.5 font-mono text-xs text-ink-200">
      {icon}
      {children}
      <button
        title={removeTitle}
        onClick={onRemove}
        className="flex size-5 items-center justify-center rounded-full text-ink-500 hover:bg-ink-800 hover:text-ink-100"
      >
        <CloseIcon />
      </button>
    </span>
  );
}
