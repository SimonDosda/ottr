import { useEffect, useState, type ReactNode } from "react";
import type { ColumnInfo, Filter, ForeignKey, Sort } from "../../bindings";
import { CellEditor } from "./CellEditor";
import { ColumnFilterPopover } from "./ColumnFilterPopover";
import { displayValue } from "./columnTypes";
import { FunnelIcon, KeyIcon, LinkIcon, SortIcon } from "./icons";

export type GridColumn = {
  info: ColumnInfo;
  /** Position of the column's value in each row. */
  index: number;
  /** Set on columns joined in from the row this foreign key references. */
  expandedFrom?: ForeignKey;
  foreignKeys: ForeignKey[];
};

type Props = {
  columns: GridColumn[];
  rows: (string | null)[][];
  firstRowNumber: number;
  sort?: Sort | null;
  onSortChange?: (sort: Sort | null) => void;
  filters?: Filter[];
  onFiltersChange?: (filters: Filter[]) => void;
  onCellEdit?: (rowIndex: number, columnIndex: number, value: string | null) => Promise<void>;
  expanded?: string[];
  onToggleExpand?: (foreignKey: string) => void;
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
  expanded = [],
  onToggleExpand,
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
          {columns.map(({ info: column, index, expandedFrom, foreignKeys }) => {
            const filter = filters.find((f) => f.column === column.name);
            const sortDirection =
              sort?.column === column.name ? (sort.descending ? "desc" : "asc") : null;
            return (
              <th
                key={index}
                title={expandedFrom && `Joined through ${expandedFrom.name}`}
                className={`relative border-r border-b border-zinc-800 py-1 pr-1 pl-2 text-left font-normal whitespace-nowrap ${expandedFrom ? "bg-sky-950/60" : ""}`}
              >
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1 font-sans font-medium text-zinc-100">
                      {!expandedFrom && column.isPrimaryKey && <KeyIcon />}
                      {expandedFrom && (
                        <span className="font-normal text-sky-400/70">
                          {expandedFrom.referencedTable}.
                        </span>
                      )}
                      {column.name}
                    </div>
                    <div className="text-[11px] text-zinc-500">{column.dataType}</div>
                  </div>
                  <div className="flex items-center">
                    {onToggleExpand &&
                      foreignKeys.map((fk) => {
                        const isExpanded = expanded.includes(fk.name);
                        return (
                          <HeaderButton
                            key={fk.name}
                            title={`${isExpanded ? "Hide" : "Show"} ${fk.referencedSchema}.${fk.referencedTable} (${fk.name})`}
                            onClick={() => onToggleExpand(fk.name)}
                          >
                            <LinkIcon active={isExpanded} />
                          </HeaderButton>
                        );
                      })}
                    {!expandedFrom && onSortChange && (
                      <HeaderButton
                        title="Sort"
                        onClick={() => onSortChange(nextSort(sort, column.name))}
                      >
                        <SortIcon direction={sortDirection} />
                      </HeaderButton>
                    )}
                    {!expandedFrom && onFiltersChange && (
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
            {columns.map(({ info, index: j, expandedFrom }) => {
              const value = row[j];
              const editable = onCellEdit && !expandedFrom;
              return editable && editing?.row === i && editing.column === j ? (
                <td key={j} className="relative border-r border-b border-zinc-800/60 px-2 py-1">
                  <CellEditor
                    initial={value}
                    column={info}
                    onSave={(next) => onCellEdit(i, j, next)}
                    onCancel={() => setEditing(null)}
                  />
                </td>
              ) : (
                <td
                  key={j}
                  title={value === null ? undefined : displayValue(value, info)}
                  onDoubleClick={editable ? () => setEditing({ row: i, column: j }) : undefined}
                  className={`max-w-xs truncate border-r border-b border-zinc-800/60 px-2 py-1 whitespace-nowrap ${expandedFrom ? "bg-sky-950/20" : ""}`}
                >
                  {value === null ? (
                    <span className="text-zinc-600 italic">NULL</span>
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
