import { useEffect, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode } from "react";
import type { ColumnInfo, Filter, ForeignKey, Sort } from "../../bindings";
import { CellEditor } from "./CellEditor";
import { ColumnFilterPopover } from "./ColumnFilterPopover";
import { displayValue } from "./columnTypes";
import { EyeOffIcon, FunnelIcon, KeyIcon, LinkIcon, SortIcon } from "./icons";

export type GridColumn = {
  info: ColumnInfo;
  /** Position of the column's value in each row. */
  index: number;
  /** Path of the expansion the column comes from, empty for the table's own columns. */
  path: string[];
  /** Set on columns joined in from the row this foreign key references. */
  expandedFrom?: ForeignKey;
  foreignKeys: ForeignKey[];
  /** Primary key of the row the value belongs to, as positions in each row. Missing when it can't be edited. */
  rowKey?: { column: string; index: number }[];
  /** In pixels. Missing when the column sizes to its content. */
  width?: number;
};

export function startsWith(path: string[], prefix: string[]) {
  return path.length >= prefix.length && prefix.every((name, i) => path[i] === name);
}

export function samePath(a: string[], b: string[]) {
  return a.length === b.length && startsWith(a, b);
}

export function isColumn(target: { column: string; path?: string[] }, column: GridColumn) {
  return target.column === column.info.name && samePath(target.path ?? [], column.path);
}

type Props = {
  columns: GridColumn[];
  rows: (string | null)[][];
  firstRowNumber: number;
  sort?: Sort | null;
  onSortChange?: (sort: Sort | null) => void;
  filters?: Filter[];
  /** `live` while the filter is still being typed. */
  onFiltersChange?: (filters: Filter[], live: boolean) => void;
  /** Columns without sort and filter buttons. */
  canSortAndFilter?: (column: GridColumn) => boolean;
  onCellEdit?: (rowIndex: number, column: GridColumn, value: string | null) => Promise<void>;
  expanded?: string[][];
  onToggleExpand?: (path: string[]) => void;
  onHideColumn?: (column: GridColumn) => void;
  onMoveColumn?: (column: GridColumn, target: GridColumn, before: boolean) => void;
  /** `null` goes back to sizing the column to its content. */
  onResizeColumn?: (column: GridColumn, width: number | null) => void;
};

type CellPosition = { row: number; column: number };

type Box = { left: number; top: number; width: number; height: number };

type ColumnDrag = {
  from: number;
  /** The column the dragged one would land next to. */
  over: number;
  before: boolean;
  /** Where the dragged column's ghost starts, in viewport pixels. It then follows the mouse. */
  ghost: Box;
  /** Where the line marking the drop position is drawn. */
  line: Box | null;
};

/** How far the ghost sits below the header, as if lifted off the grid. */
const LIFT = 12;

const MIN_WIDTH = 60;

function widthStyle(column: GridColumn): CSSProperties | undefined {
  const { width } = column;
  return width === undefined ? undefined : { width, minWidth: width, maxWidth: width };
}

/**
 * Follows the mouse until the button is released, so a drag keeps working outside the header.
 * Moves are handled at most once per frame.
 */
function trackMouse(onMove: (e: globalThis.MouseEvent) => void, onUp: () => void) {
  let frame = 0;
  let latest: globalThis.MouseEvent;
  const move = (e: globalThis.MouseEvent) => {
    latest = e;
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      onMove(latest);
    });
  };
  const up = () => {
    cancelAnimationFrame(frame);
    document.removeEventListener("mousemove", move);
    document.removeEventListener("mouseup", up);
    onUp();
  };
  document.addEventListener("mousemove", move);
  document.addEventListener("mouseup", up);
}

function nextSort(current: Sort | null | undefined, column: GridColumn): Sort | null {
  const target = { column: column.info.name, path: column.path };
  if (!current || !isColumn(current, column)) return { ...target, descending: false };
  return current.descending ? null : { ...target, descending: true };
}

export function ResultGrid({
  columns,
  rows,
  firstRowNumber,
  sort,
  onSortChange,
  filters = [],
  onFiltersChange,
  canSortAndFilter = () => true,
  onCellEdit,
  expanded = [],
  onToggleExpand,
  onHideColumn,
  onMoveColumn,
  onResizeColumn,
}: Props) {
  const [openFilter, setOpenFilter] = useState<number | null>(null);
  const [editing, setEditing] = useState<CellPosition | null>(null);
  const [drag, setDrag] = useState<ColumnDrag | null>(null);
  const ghostRef = useRef<HTMLDivElement>(null);

  const canEdit = !!onCellEdit;
  useEffect(() => setEditing(null), [rows, canEdit]);

  const setColumnFilter = (column: GridColumn, filter: Filter | null, live: boolean) => {
    onFiltersChange?.(
      [
        ...filters.filter((f) => !isColumn(f, column)),
        ...(filter ? [{ ...filter, path: column.path }] : []),
      ],
      live,
    );
    if (!live) setOpenFilter(null);
  };

  /**
   * A header only starts moving once the mouse has gone a few pixels, so clicks still work.
   * The drop position only depends on the mouse's x, so it keeps following when the mouse drifts
   * off the header row. The ghost is moved directly, and the grid only re-renders when the drop
   * position changes.
   */
  const startMove = (e: MouseEvent<HTMLElement>, column: GridColumn) => {
    if (!onMoveColumn || e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button, input, select, textarea, form")) return;
    e.preventDefault();
    const startX = e.clientX;
    const headers = [
      ...e.currentTarget.parentElement!.querySelectorAll<HTMLElement>("th[data-column]"),
    ];
    const header = e.currentTarget.getBoundingClientRect();
    const table = e.currentTarget.closest("table")!.getBoundingClientRect();
    const top = header.top;
    const height = Math.min(table.bottom, window.innerHeight) - top;
    let target: ColumnDrag | null = null;
    trackMouse(
      (move) => {
        if (!target && Math.abs(move.clientX - startX) < 4) return;
        const left = header.left + move.clientX - startX;
        if (ghostRef.current) ghostRef.current.style.left = `${left}px`;

        const th =
          headers.find((h) => move.clientX < h.getBoundingClientRect().right) ??
          headers[headers.length - 1];
        const rect = th.getBoundingClientRect();
        const over = Number(th.dataset.column);
        const before = move.clientX < rect.left + rect.width / 2;
        if (target && target.over === over && target.before === before) return;

        target = {
          from: column.index,
          over,
          before,
          ghost: { left, top: top + LIFT, width: header.width, height: height - LIFT },
          line:
            over === column.index
              ? null
              : { left: (before ? rect.left : rect.right) - 1, top, width: 3, height },
        };
        setDrag(target);
      },
      () => {
        setDrag(null);
        document.body.style.cursor = "";
        const to = target && columns.find((c) => c.index === target!.over);
        if (to && to !== column) onMoveColumn(column, to, target!.before);
      },
    );
    document.body.style.cursor = "grabbing";
  };

  const startResize = (e: MouseEvent<HTMLElement>, column: GridColumn) => {
    if (!onResizeColumn) return;
    e.preventDefault();
    e.stopPropagation();
    const startX = e.clientX;
    const startWidth = e.currentTarget.parentElement!.offsetWidth;
    trackMouse(
      (move) =>
        onResizeColumn(column, Math.max(MIN_WIDTH, Math.round(startWidth + move.clientX - startX))),
      () => {},
    );
  };

  const dragged = drag && columns.find((c) => c.index === drag.from);

  return (
    <>
      {drag?.line && (
        <div
          style={drag.line}
          className="pointer-events-none fixed z-40 rounded-full bg-brand-500 shadow-[0_0_6px_var(--color-brand-500)]"
        />
      )}
      {drag && dragged && (
        <div
          ref={ghostRef}
          style={drag.ghost}
          className="pointer-events-none fixed z-30 overflow-hidden rounded border border-brand-500/70 bg-brand-500/10 opacity-90 shadow-2xl shadow-ink-950/60"
        >
          <div className="truncate bg-ink-900/90 py-1 pr-1 pl-2 text-xs">
            <div className="truncate font-medium text-ink-100">
              {dragged.expandedFrom && (
                <span className="font-normal text-brand-400/70">
                  {dragged.expandedFrom.referencedTable}.
                </span>
              )}
              {dragged.info.name}
            </div>
            <div className="truncate font-mono text-[11px] text-ink-500">{dragged.info.dataType}</div>
          </div>
        </div>
      )}
      <table className="border-separate border-spacing-0 font-mono text-xs">
        <thead className="sticky top-0 z-10 bg-ink-900">
          <tr>
            <th className="border-r border-b border-ink-800 px-2 py-1" />
            {columns.map((gridColumn) => {
              const { info: column, index, path, expandedFrom, foreignKeys } = gridColumn;
              const filter = filters.find((f) => isColumn(f, gridColumn));
              const sortDirection =
                sort && isColumn(sort, gridColumn) ? (sort.descending ? "desc" : "asc") : null;
              return (
                <th
                  key={index}
                  data-column={index}
                  title={expandedFrom && `Joined through ${path.join(" → ")}`}
                  style={widthStyle(gridColumn)}
                  onMouseDown={(e) => startMove(e, gridColumn)}
                  className={`relative border-r border-b border-ink-800 py-1 pr-1 pl-2 text-left font-normal whitespace-nowrap ${expandedFrom ? "bg-brand-950/60" : ""} ${onMoveColumn ? "cursor-grab" : ""} ${drag?.from === index ? "opacity-50" : ""}`}
                >
                  <div className="flex items-center gap-3">
                    <div className="min-w-0 flex-1 overflow-hidden">
                      <div className="flex items-center gap-1 font-sans font-medium text-ink-100">
                        {!expandedFrom && column.isPrimaryKey && <KeyIcon />}
                        {expandedFrom && (
                          <span className="font-normal text-brand-400/70">
                            {expandedFrom.referencedTable}.
                          </span>
                        )}
                        {column.name}
                      </div>
                      <div className="text-[11px] text-ink-500">{column.dataType}</div>
                    </div>
                    <div className="flex items-center">
                      {onToggleExpand &&
                        foreignKeys.map((fk) => {
                          const fkPath = [...path, fk.name];
                          const isExpanded = expanded.some((p) => samePath(p, fkPath));
                          return (
                            <HeaderButton
                              key={fk.name}
                              title={`${isExpanded ? "Hide" : "Show"} ${fk.referencedSchema}.${fk.referencedTable} (${fk.name})`}
                              onClick={() => onToggleExpand(fkPath)}
                            >
                              <LinkIcon active={isExpanded} />
                            </HeaderButton>
                          );
                        })}
                      {onSortChange && canSortAndFilter(gridColumn) && (
                        <HeaderButton
                          title="Sort"
                          onClick={() => onSortChange(nextSort(sort, gridColumn))}
                        >
                          <SortIcon direction={sortDirection} />
                        </HeaderButton>
                      )}
                      {onFiltersChange && canSortAndFilter(gridColumn) && (
                        <HeaderButton
                          title={filter ? "Edit filter" : "Filter"}
                          onClick={() => setOpenFilter((open) => (open === index ? null : index))}
                        >
                          <FunnelIcon active={!!filter} />
                        </HeaderButton>
                      )}
                      {onHideColumn && (
                        <HeaderButton title="Hide column" onClick={() => onHideColumn(gridColumn)}>
                          <EyeOffIcon />
                        </HeaderButton>
                      )}
                    </div>
                  </div>
                  {onResizeColumn && (
                    <div
                      title="Drag to resize, double-click to fit"
                      onMouseDown={(e) => startResize(e, gridColumn)}
                      onDoubleClick={() => onResizeColumn(gridColumn, null)}
                      className="absolute top-0 right-0 z-10 h-full w-1.5 cursor-col-resize hover:bg-brand-500/40"
                    />
                  )}
                  {openFilter === index && (
                    <ColumnFilterPopover
                      column={column}
                      initial={filter}
                      onChange={(f) => setColumnFilter(gridColumn, f, true)}
                      onApply={(f) => setColumnFilter(gridColumn, f, false)}
                      onClose={() => setOpenFilter(null)}
                    />
                  )}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} className="hover:bg-ink-900">
              <td className="border-r border-b border-ink-800/60 px-2 py-1 text-right text-ink-600 select-none">
                {firstRowNumber + i}
              </td>
              {columns.map((column) => {
                const { info, index: j, expandedFrom, rowKey } = column;
                const value = row[j];
                const editable = onCellEdit && rowKey?.every((k) => row[k.index] !== null);
                return editable && editing?.row === i && editing.column === j ? (
                  <td
                    key={j}
                    style={widthStyle(column)}
                    className="relative border-r border-b border-ink-800/60 px-2 py-1"
                  >
                    <CellEditor
                      initial={value}
                      column={info}
                      onSave={(next) => onCellEdit(i, column, next)}
                      onCancel={() => setEditing(null)}
                    />
                  </td>
                ) : (
                  <td
                    key={j}
                    title={value === null ? undefined : displayValue(value, info)}
                    style={widthStyle(column)}
                    onDoubleClick={editable ? () => setEditing({ row: i, column: j }) : undefined}
                    className={`max-w-xs truncate border-r border-b border-ink-800/60 px-2 py-1 whitespace-nowrap ${expandedFrom ? "bg-brand-950/20" : ""}`}
                  >
                    {value === null ? (
                      <span className="text-ink-600 italic">NULL</span>
                    ) : (
                      displayValue(value, info)
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function HeaderButton({
  title,
  onClick,
  children,
}: {
  title: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      title={title}
      onClick={onClick}
      onMouseDown={(e) => e.stopPropagation()}
      className="rounded p-1 hover:bg-ink-800"
    >
      {children}
    </button>
  );
}
