import { useEffect, useState } from "react";
import {
  commands,
  type ColumnInfo,
  type ColumnRef,
  type ColumnWidth,
  type Filter,
  type ForeignKey,
  type Sort,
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
import { arrange, moveColumn } from "./columnLayout";
import { HiddenColumnsPopover } from "./HiddenColumnsPopover";
import { SaveViewPopover } from "./SaveViewPopover";
import { SqlPanel } from "./SqlPanel";

const PAGE_SIZE = 50;

type Load =
  | { status: "loading"; page: TablePage | null }
  | { status: "ready"; page: TablePage }
  | { status: "error"; error: string };

/** The part of each row that comes from one table: the table itself, or one expansion. */
type Segment = {
  schema: string;
  table: string;
  path: string[];
  start: number;
  columns: ColumnInfo[];
  key: { column: string; index: number }[];
  /** Foreign keys of the segment's table. */
  foreignKeys: ForeignKey[];
  /** The foreign key this segment was expanded from. */
  expandedFrom?: ForeignKey;
};

function segments(page: TablePage, table: SelectedTable): Segment[] {
  const segment = (start: number, fields: Omit<Segment, "start" | "key">): Segment => ({
    ...fields,
    start,
    key: fields.columns.flatMap((c, i) =>
      c.isPrimaryKey ? [{ column: c.name, index: start + i }] : [],
    ),
  });
  let start = page.columns.length;
  return [
    segment(0, {
      schema: table.schema,
      table: table.name,
      path: [],
      columns: page.columns,
      foreignKeys: page.foreignKeys,
    }),
    ...page.expansions.map((expansion) => {
      const joined = segment(start, {
        schema: expansion.foreignKey.referencedSchema,
        table: expansion.foreignKey.referencedTable,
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
function gridColumns(page: TablePage, table: SelectedTable): GridColumn[] {
  const all = segments(page, table);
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
        rowKey: segment.key.length > 0 ? segment.key : undefined,
      },
      ...children.filter((child) => after(child.expandedFrom!) === i).flatMap(place),
    ]);
  };
  return place(all[0]);
}

export function TableView({ table }: { table: SelectedTable }) {
  const [offset, setOffset] = useState(0);
  const [sort, setSort] = useState<Sort | null>(table.view?.sort ?? null);
  const [filters, setFilters] = useState<Filter[]>(table.view?.filters ?? []);
  const [expand, setExpand] = useState<string[][]>(table.view?.expand ?? []);
  const [hidden, setHidden] = useState<ColumnRef[]>(table.view?.hidden ?? []);
  const [order, setOrder] = useState<ColumnRef[]>(table.view?.order ?? []);
  const [widths, setWidths] = useState<ColumnWidth[]>(table.view?.widths ?? []);
  const [sql, setSql] = useState<string | null>(table.view?.sql ?? null);
  const [sqlExpand, setSqlExpand] = useState<string[][]>(table.view?.sqlExpand ?? []);
  const [showingSql, setShowingSql] = useState(!!table.view?.sql);
  const [savingView, setSavingView] = useState(false);
  const [showingHidden, setShowingHidden] = useState(false);
  const saveView = useExplorer((s) => s.saveView);
  const [columns, setColumns] = useState<GridColumn[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const [load, setLoad] = useState<Load>({ status: "loading", page: null });

  /** Custom SQL has its own expansions, applied on top of it. Sort and filters are off. */
  const joined = sql === null ? expand : sqlExpand;
  const setJoined = sql === null ? setExpand : setSqlExpand;

  useEffect(() => {
    let stale = false;
    setLoad((prev) => ({ status: "loading", page: prev.status === "error" ? null : prev.page }));
    commands
      .fetchTablePage(table.connectionId, table.schema, table.name, {
        filters: sql === null ? filters : [],
        sort: sql === null ? sort : null,
        expand: joined,
        sql,
        offset,
        limit: PAGE_SIZE,
      })
      .then((page) => {
        if (stale) return;
        setLoad({ status: "ready", page });
        setColumns(gridColumns(page, table));
      })
      .catch((e) => !stale && setLoad({ status: "error", error: String(e) }));
    return () => {
      stale = true;
    };
  }, [table, filters, sort, joined, sql, offset, reloadKey]);

  const changeSort = (next: Sort | null) => {
    setSort(next);
    setOffset(0);
  };

  const changeFilters = (next: Filter[]) => {
    setFilters(next);
    setOffset(0);
  };

  const saveAsView = (name: string, asNew: boolean) =>
    saveView({
      id: asNew || !table.view ? crypto.randomUUID() : table.view.id,
      connectionId: table.connectionId,
      name,
      schema: table.schema,
      table: table.name,
      filters,
      sort,
      expand,
      hidden,
      order,
      widths,
      sql,
      sqlExpand,
    });

  /**
   * Collapsing an expansion also collapses the ones inside it, and drops their sort, filters and
   * column layout.
   */
  const toggleExpand = (path: string[]) => {
    if (!joined.some((p) => samePath(p, path))) {
      setJoined([...joined, path]);
      return;
    }
    const inside = (target: { path?: string[] }) => startsWith(target.path ?? [], path);
    setJoined(joined.filter((p) => !startsWith(p, path)));
    if (sort && inside(sort)) changeSort(null);
    if (filters.some(inside)) changeFilters(filters.filter((f) => !inside(f)));
    setHidden(hidden.filter((h) => !inside(h)));
    setOrder(order.filter((o) => !inside(o)));
    setWidths(widths.filter((w) => !inside(w)));
  };

  const hideColumn = (column: GridColumn) =>
    setHidden([...hidden, { column: column.info.name, path: column.path }]);

  const showColumn = (column: ColumnRef) => {
    const next = hidden.filter((h) => h !== column);
    setHidden(next);
    if (next.length === 0) setShowingHidden(false);
  };

  const showAllColumns = () => {
    setHidden([]);
    setShowingHidden(false);
  };

  const arranged = arrange(columns, order);

  const visibleColumns = arranged
    .filter((c) => !hidden.some((h) => isColumn(h, c)))
    .map((c) => ({ ...c, width: widths.find((w) => isColumn(w, c))?.width }));

  const changeOrder = (column: GridColumn, target: GridColumn, before: boolean) =>
    setOrder(moveColumn(arranged, column, target, before));

  const resizeColumn = (column: GridColumn, width: number | null) =>
    setWidths([
      ...widths.filter((w) => !isColumn(w, column)),
      ...(width === null ? [] : [{ column: column.info.name, path: column.path, width }]),
    ]);

  const columnLabel = (target: { column: string; path?: string[] }) => {
    const fk = columns.find((c) => isColumn(target, c))?.expandedFrom;
    return fk ? `${fk.referencedTable}.${target.column}` : target.column;
  };

  const page = load.status === "error" ? null : load.page;
  const rowCount = page?.rows.length ?? 0;

  /** What the grid shows: the visible columns, in their order. */
  const generatedSql =
    sql === null && page
      ? `SELECT\n  ${visibleColumns.map((c) => page.select[c.index]).join(",\n  ")}\n${page.from}`
      : null;

  /**
   * Running the query unchanged only reloads, so the generated one keeps its column tools.
   * Running new SQL drops the expansions applied on top of the previous one, whose foreign keys
   * it may no longer have.
   */
  const runSql = (text: string) => {
    if (text.trim() === (sql ?? generatedSql)?.trim()) {
      setReloadKey((k) => k + 1);
      return;
    }
    setSql(text);
    setSqlExpand([]);
    setOffset(0);
    setReloadKey((k) => k + 1);
  };

  const resetSql = () => {
    setSql(null);
    setOffset(0);
  };

  const panelSql = sql ?? generatedSql;

  /**
   * Every copy of the edited row on the page is updated: the same referenced row often appears
   * on many rows, and a table can show up more than once (two foreign keys to it, or to itself).
   * A key change can cascade or repoint an expansion, so the page is reloaded instead.
   */
  const editCell = async (rowIndex: number, column: GridColumn, value: string | null) => {
    if (load.status !== "ready" || !column.rowKey) return;
    const { page } = load;
    const row = page.rows[rowIndex];
    const fk = column.expandedFrom;
    const schema = fk?.referencedSchema ?? table.schema;
    const name = fk?.referencedTable ?? table.name;
    const keyValues = column.rowKey.map((k) => row[k.index]);
    const updated = await commands.updateCell(table.connectionId, schema, name, {
      key: column.rowKey.map((k, i) => ({ column: k.column, value: keyValues[i] ?? "" })),
      column: column.info.name,
      value,
    });

    const all = segments(page, table);
    const isTarget = (s: Segment) => s.schema === schema && s.table === name;
    const changesKey = all.some(
      (s) =>
        (isTarget(s) && s.expandedFrom?.referencedColumns.includes(column.info.name)) ||
        (s.expandedFrom?.columns.includes(column.info.name) &&
          all.some((parent) => isChild(s, parent) && isTarget(parent))),
    );
    if (changesKey) {
      setReloadKey((k) => k + 1);
      return;
    }

    const copies = all.filter(isTarget);
    const replaceCopies = (r: (string | null)[]) =>
      copies.reduce(
        (r, s) =>
          s.key.length > 0 && s.key.every((k, i) => r[k.index] === keyValues[i])
            ? [...r.slice(0, s.start), ...updated, ...r.slice(s.start + updated.length)]
            : r,
        r,
      );
    setLoad((prev) =>
      prev.status === "ready"
        ? { ...prev, page: { ...prev.page, rows: prev.page.rows.map(replaceCopies) } }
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
        {sql !== null && (
          <button
            onClick={resetSql}
            title="Reset to the generated SQL"
            className="shrink-0 rounded bg-brand-950 px-2 py-0.5 text-xs text-brand-300 hover:bg-brand-900"
          >
            Custom SQL ×
          </button>
        )}
        {sql === null && sort && (
          <button
            onClick={() => changeSort(null)}
            title="Clear sort"
            className="shrink-0 rounded bg-ink-800 px-2 py-0.5 text-xs text-ink-300 hover:bg-ink-700"
          >
            Sorted by {columnLabel(sort)} {sort.descending ? "↓" : "↑"} ×
          </button>
        )}
        {sql === null && filters.length > 0 && (
          <button
            onClick={() => changeFilters([])}
            title={filters.map(columnLabel).join(", ")}
            className="shrink-0 rounded bg-brand-950 px-2 py-0.5 text-xs text-brand-300 hover:bg-brand-900"
          >
            {filters.length === 1 ? "1 filter" : `${filters.length} filters`} ×
          </button>
        )}
        {hidden.length > 0 && (
          <div className="relative shrink-0" onMouseDown={(e) => e.stopPropagation()}>
            <button
              onClick={() => setShowingHidden((open) => !open)}
              className="rounded bg-ink-800 px-2 py-0.5 text-xs text-ink-300 hover:bg-ink-700"
            >
              {hidden.length === 1 ? "1 hidden column" : `${hidden.length} hidden columns`} ▾
            </button>
            {showingHidden && (
              <HiddenColumnsPopover
                hidden={hidden}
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

      {showingSql && panelSql !== null && (
        <SqlPanel
          connectionId={table.connectionId}
          sql={panelSql}
          isCustom={sql !== null}
          onRun={runSql}
          onReset={resetSql}
        />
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
            sort={sql === null ? sort : null}
            onSortChange={sql === null ? changeSort : undefined}
            filters={sql === null ? filters : []}
            onFiltersChange={sql === null ? changeFilters : undefined}
            onCellEdit={sql === null && load.status === "ready" ? editCell : undefined}
            expanded={joined}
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
