import { useEffect, useState } from "react";
import {
  commands,
  type ColumnInfo,
  type Filter,
  type ForeignKey,
  type Sort,
  type TablePage,
} from "../../bindings";
import type { SelectedTable } from "../../stores/explorer";
import { isColumn, ResultGrid, type GridColumn } from "../results/ResultGrid";

const PAGE_SIZE = 50;

type Load =
  | { status: "loading"; page: TablePage | null }
  | { status: "ready"; page: TablePage }
  | { status: "error"; error: string };

/** The part of each row that comes from one table: the table itself, or one expansion. */
type Segment = {
  schema: string;
  table: string;
  start: number;
  columns: ColumnInfo[];
  key: { column: string; index: number }[];
  foreignKey?: ForeignKey;
};

function segment(
  schema: string,
  table: string,
  start: number,
  columns: ColumnInfo[],
  foreignKey?: ForeignKey,
): Segment {
  const key = columns.flatMap((c, i) =>
    c.isPrimaryKey ? [{ column: c.name, index: start + i }] : [],
  );
  return { schema, table, start, columns, key, foreignKey };
}

function segments(page: TablePage, table: SelectedTable): Segment[] {
  let start = page.columns.length;
  return [
    segment(table.schema, table.name, 0, page.columns),
    ...page.expansions.map((expansion) => {
      const fk = page.foreignKeys.find((k) => k.name === expansion.foreignKey)!;
      const joined = segment(fk.referencedSchema, fk.referencedTable, start, expansion.columns, fk);
      start += expansion.columns.length;
      return joined;
    }),
  ];
}

function segmentColumns(segment: Segment): GridColumn[] {
  return segment.columns.map((info, i) => ({
    info,
    index: segment.start + i,
    expandedFrom: segment.foreignKey,
    foreignKeys: [],
    rowKey: segment.key.length > 0 ? segment.key : undefined,
  }));
}

/** Each expansion's columns go right after the last column of its foreign key. */
function gridColumns(page: TablePage, table: SelectedTable): GridColumn[] {
  const [base, ...joined] = segments(page, table);
  const position = new Map(page.columns.map((c, i) => [c.name, i]));
  const after = (fk: ForeignKey) => Math.max(...fk.columns.map((c) => position.get(c)!));
  return segmentColumns(base).flatMap((column, i) => [
    { ...column, foreignKeys: page.foreignKeys.filter((fk) => fk.columns.includes(column.info.name)) },
    ...joined.filter((s) => after(s.foreignKey!) === i).flatMap(segmentColumns),
  ]);
}

export function TableView({ table }: { table: SelectedTable }) {
  const [offset, setOffset] = useState(0);
  const [sort, setSort] = useState<Sort | null>(null);
  const [filters, setFilters] = useState<Filter[]>([]);
  const [expand, setExpand] = useState<string[]>([]);
  const [columns, setColumns] = useState<GridColumn[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const [load, setLoad] = useState<Load>({ status: "loading", page: null });

  useEffect(() => {
    let stale = false;
    setLoad((prev) => ({ status: "loading", page: prev.status === "error" ? null : prev.page }));
    commands
      .fetchTablePage(table.connectionId, table.schema, table.name, {
        filters,
        sort,
        expand,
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
  }, [table, filters, sort, expand, offset, reloadKey]);

  const changeSort = (next: Sort | null) => {
    setSort(next);
    setOffset(0);
  };

  const changeFilters = (next: Filter[]) => {
    setFilters(next);
    setOffset(0);
  };

  const toggleExpand = (foreignKey: string) => {
    if (!expand.includes(foreignKey)) {
      setExpand([...expand, foreignKey]);
      return;
    }
    setExpand(expand.filter((k) => k !== foreignKey));
    if (sort?.foreignKey === foreignKey) changeSort(null);
    if (filters.some((f) => f.foreignKey === foreignKey)) {
      changeFilters(filters.filter((f) => f.foreignKey !== foreignKey));
    }
  };

  const columnLabel = (target: { column: string; foreignKey?: string | null }) => {
    const fk = columns.find((c) => isColumn(target, c))?.expandedFrom;
    return fk ? `${fk.referencedTable}.${target.column}` : target.column;
  };

  const page = load.status === "error" ? null : load.page;
  const rowCount = page?.rows.length ?? 0;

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

    const changesKey = fk
      ? fk.referencedColumns.includes(column.info.name)
      : page.expansions.some((e) =>
          page.foreignKeys.some((k) => k.name === e.foreignKey && k.columns.includes(column.info.name)),
        );
    if (changesKey) {
      setReloadKey((k) => k + 1);
      return;
    }

    const copies = segments(page, table).filter((s) => s.schema === schema && s.table === name);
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
      <header className="flex items-center gap-3 border-b border-zinc-800 px-4 py-2">
        <h1 className="truncate font-medium text-zinc-100">
          <span className="text-zinc-500">{table.schema}.</span>
          {table.name}
        </h1>
        {sort && (
          <button
            onClick={() => changeSort(null)}
            title="Clear sort"
            className="shrink-0 rounded bg-zinc-800 px-2 py-0.5 text-xs text-zinc-300 hover:bg-zinc-700"
          >
            Sorted by {columnLabel(sort)} {sort.descending ? "↓" : "↑"} ×
          </button>
        )}
        {filters.length > 0 && (
          <button
            onClick={() => changeFilters([])}
            title={filters.map(columnLabel).join(", ")}
            className="shrink-0 rounded bg-sky-950 px-2 py-0.5 text-xs text-sky-300 hover:bg-sky-900"
          >
            {filters.length === 1 ? "1 filter" : `${filters.length} filters`} ×
          </button>
        )}
        <div className="flex-1" />
        {load.status === "loading" && <span className="text-xs text-zinc-500">Loading…</span>}
        {page && (
          <span className="text-xs text-zinc-400 tabular-nums">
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
      </header>

      {load.status === "error" && (
        <p className="mx-4 mt-3 rounded bg-red-950 px-3 py-2 text-xs text-red-300">{load.error}</p>
      )}

      <div className="flex-1 overflow-auto">
        {columns.length > 0 && (
          <ResultGrid
            columns={columns}
            rows={page?.rows ?? []}
            firstRowNumber={offset + 1}
            sort={sort}
            onSortChange={changeSort}
            filters={filters}
            onFiltersChange={changeFilters}
            onCellEdit={load.status === "ready" ? editCell : undefined}
            expanded={expand}
            onToggleExpand={toggleExpand}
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
  disabled: boolean;
  children: string;
}) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="rounded border border-zinc-700 px-2 py-0.5 text-xs hover:bg-zinc-800 disabled:opacity-40"
    >
      {children}
    </button>
  );
}
