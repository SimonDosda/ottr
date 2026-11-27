import { useEffect, useState } from "react";
import { commands, type Sort, type TablePage } from "../../bindings";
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
  const [reloadKey, setReloadKey] = useState(0);
  const [load, setLoad] = useState<Load>({ status: "loading", page: null });

  useEffect(() => {
    let stale = false;
    setLoad((prev) => ({ status: "loading", page: prev.status === "error" ? null : prev.page }));
    commands
      .fetchTablePage(table.connectionId, table.schema, table.name, sort, offset, PAGE_SIZE)
      .then((page) => !stale && setLoad({ status: "ready", page }))
      .catch((e) => !stale && setLoad({ status: "error", error: String(e) }));
    return () => {
      stale = true;
    };
  }, [table, sort, offset, reloadKey]);

  const changeSort = (next: Sort | null) => {
    setSort(next);
    setOffset(0);
  };

  const page = load.status === "error" ? null : load.page;
  const rowCount = page?.rows.length ?? 0;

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

      <div className="flex-1 overflow-auto">
        {load.status === "error" ? (
          <p className="m-4 rounded bg-red-950 px-3 py-2 text-xs text-red-300">{load.error}</p>
        ) : (
          page && (
            <ResultGrid
              columns={page.columns}
              rows={page.rows}
              firstRowNumber={offset + 1}
              sort={sort}
              onSortChange={changeSort}
            />
          )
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
