import { useEffect, useState } from "react";
import { commands, type ColumnInfo, type Filter, type Sort, type TablePage } from "../../bindings";
import type { SelectedTable } from "../../stores/explorer";
import { ResultGrid } from "../results/ResultGrid";

const PAGE_SIZE = 50;

type Load =
  | { status: "loading"; page: TablePage | null }
  | { status: "ready"; page: TablePage }
  | { status: "error"; error: string };

export function TableView({ table }: { table: SelectedTable }) {
  const [offset, setOffset] = useState(0);
  const [sort, setSort] = useState<Sort | null>(null);
  const [filters, setFilters] = useState<Filter[]>([]);
  const [columns, setColumns] = useState<ColumnInfo[]>([]);
  const [reloadKey, setReloadKey] = useState(0);
  const [load, setLoad] = useState<Load>({ status: "loading", page: null });

  useEffect(() => {
    let stale = false;
    setLoad((prev) => ({ status: "loading", page: prev.status === "error" ? null : prev.page }));
    commands
      .fetchTablePage(table.connectionId, table.schema, table.name, {
        filters,
        sort,
        offset,
        limit: PAGE_SIZE,
      })
      .then((page) => {
        if (stale) return;
        setLoad({ status: "ready", page });
        setColumns(page.columns);
      })
      .catch((e) => !stale && setLoad({ status: "error", error: String(e) }));
    return () => {
      stale = true;
    };
  }, [table, filters, sort, offset, reloadKey]);

  const changeSort = (next: Sort | null) => {
    setSort(next);
    setOffset(0);
  };

  const changeFilters = (next: Filter[]) => {
    setFilters(next);
    setOffset(0);
  };

  const page = load.status === "error" ? null : load.page;
  const rowCount = page?.rows.length ?? 0;
  const editable = load.status === "ready" && load.page.columns.some((c) => c.isPrimaryKey);

  const editCell = async (rowIndex: number, columnIndex: number, value: string | null) => {
    if (load.status !== "ready") return;
    const { columns, rows } = load.page;
    const key = columns.flatMap((c, i) =>
      c.isPrimaryKey ? [{ column: c.name, value: rows[rowIndex][i] ?? "" }] : [],
    );
    const updated = await commands.updateCell(table.connectionId, table.schema, table.name, {
      key,
      column: columns[columnIndex].name,
      value,
    });
    setLoad((prev) =>
      prev.status === "ready"
        ? {
            ...prev,
            page: { ...prev.page, rows: prev.page.rows.map((r, i) => (i === rowIndex ? updated : r)) },
          }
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
            Sorted by {sort.column} {sort.descending ? "↓" : "↑"} ×
          </button>
        )}
        {filters.length > 0 && (
          <button
            onClick={() => changeFilters([])}
            title={filters.map((f) => f.column).join(", ")}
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
            onCellEdit={editable ? editCell : undefined}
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
