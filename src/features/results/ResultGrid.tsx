import { useEffect, useState, type ReactNode } from "react";
import type { ColumnInfo, Filter, Sort } from "../../bindings";
import { CellEditor } from "./CellEditor";
import { ColumnFilterPopover } from "./ColumnFilterPopover";
import { displayValue } from "./columnTypes";
import { FunnelIcon, KeyIcon, SortIcon } from "./icons";

type Props = {
  columns: ColumnInfo[];
  rows: (string | null)[][];
  firstRowNumber: number;
  sort?: Sort | null;
  onSortChange?: (sort: Sort | null) => void;
  filters?: Filter[];
  onFiltersChange?: (filters: Filter[]) => void;
  onCellEdit?: (rowIndex: number, columnIndex: number, value: string | null) => Promise<void>;
};

type CellPosition = { row: number; column: number };

function nextSort(current: Sort | null | undefined, column: string): Sort | null {
  if (current?.column !== column) return { column, descending: false };
  return current.descending ? null : { column, descending: true };
}

export function ResultGrid({
  columns,
  rows,
  firstRowNumber,
  sort,
  onSortChange,
  filters = [],
  onFiltersChange,
  onCellEdit,
}: Props) {
  const [openFilter, setOpenFilter] = useState<string | null>(null);
  const [editing, setEditing] = useState<CellPosition | null>(null);

  const canEdit = !!onCellEdit;
  useEffect(() => setEditing(null), [rows, canEdit]);

  const setColumnFilter = (column: string, filter: Filter | null) => {
    onFiltersChange?.([...filters.filter((f) => f.column !== column), ...(filter ? [filter] : [])]);
    setOpenFilter(null);
  };

  return (
    <table className="border-separate border-spacing-0 font-mono text-xs">
      <thead className="sticky top-0 z-10 bg-zinc-900">
        <tr>
          <th className="border-r border-b border-zinc-800 px-2 py-1" />
          {columns.map((column) => {
            const filter = filters.find((f) => f.column === column.name);
            const sortDirection =
              sort?.column === column.name ? (sort.descending ? "desc" : "asc") : null;
            return (
              <th
                key={column.name}
                className="relative border-r border-b border-zinc-800 py-1 pr-1 pl-2 text-left font-normal whitespace-nowrap"
              >
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1 font-sans font-medium text-zinc-100">
                      {column.isPrimaryKey && <KeyIcon />}
                      {column.name}
                    </div>
                    <div className="text-[11px] text-zinc-500">{column.dataType}</div>
                  </div>
                  <div className="flex items-center">
                    {onSortChange && (
                      <HeaderButton
                        title="Sort"
                        onClick={() => onSortChange(nextSort(sort, column.name))}
                      >
                        <SortIcon direction={sortDirection} />
                      </HeaderButton>
                    )}
                    {onFiltersChange && (
                      <HeaderButton
                        title={filter ? "Edit filter" : "Filter"}
                        onClick={() =>
                          setOpenFilter((open) => (open === column.name ? null : column.name))
                        }
                      >
                        <FunnelIcon active={!!filter} />
                      </HeaderButton>
                    )}
                  </div>
                </div>
                {openFilter === column.name && (
                  <ColumnFilterPopover
                    column={column}
                    initial={filter}
                    onApply={(f) => setColumnFilter(column.name, f)}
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
          <tr key={i} className="hover:bg-zinc-900">
            <td className="border-r border-b border-zinc-800/60 px-2 py-1 text-right text-zinc-600 select-none">
              {firstRowNumber + i}
            </td>
            {row.map((value, j) =>
              onCellEdit && editing?.row === i && editing.column === j ? (
                <td key={j} className="relative border-r border-b border-zinc-800/60 px-2 py-1">
                  <CellEditor
                    initial={value}
                    column={columns[j]}
                    onSave={(next) => onCellEdit(i, j, next)}
                    onCancel={() => setEditing(null)}
                  />
                </td>
              ) : (
                <td
                  key={j}
                  title={value === null ? undefined : displayValue(value, columns[j])}
                  onDoubleClick={onCellEdit && (() => setEditing({ row: i, column: j }))}
                  className="max-w-xs truncate border-r border-b border-zinc-800/60 px-2 py-1 whitespace-nowrap"
                >
                  {value === null ? (
                    <span className="text-zinc-600 italic">NULL</span>
                  ) : (
                    displayValue(value, columns[j])
                  )}
                </td>
              ),
            )}
          </tr>
        ))}
      </tbody>
    </table>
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
      className="rounded p-1 hover:bg-zinc-800"
    >
      {children}
    </button>
  );
}
