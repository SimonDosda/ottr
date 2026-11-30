import { useEffect, useState, type ReactNode } from "react";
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
  onFiltersChange?: (filters: Filter[]) => void;
  onCellEdit?: (rowIndex: number, column: GridColumn, value: string | null) => Promise<void>;
  expanded?: string[][];
  onToggleExpand?: (path: string[]) => void;
  onHideColumn?: (column: GridColumn) => void;
};

type CellPosition = { row: number; column: number };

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
  onCellEdit,
  expanded = [],
  onToggleExpand,
  onHideColumn,
}: Props) {
  const [openFilter, setOpenFilter] = useState<number | null>(null);
  const [editing, setEditing] = useState<CellPosition | null>(null);

  const canEdit = !!onCellEdit;
  useEffect(() => setEditing(null), [rows, canEdit]);

  const setColumnFilter = (column: GridColumn, filter: Filter | null) => {
    onFiltersChange?.([
      ...filters.filter((f) => !isColumn(f, column)),
      ...(filter ? [{ ...filter, path: column.path }] : []),
    ]);
    setOpenFilter(null);
  };

  return (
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
                title={expandedFrom && `Joined through ${path.join(" → ")}`}
                className={`relative border-r border-b border-ink-800 py-1 pr-1 pl-2 text-left font-normal whitespace-nowrap ${expandedFrom ? "bg-brand-950/60" : ""}`}
              >
                <div className="flex items-center gap-3">
                  <div className="min-w-0 flex-1">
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
                    {onSortChange && (
                      <HeaderButton
                        title="Sort"
                        onClick={() => onSortChange(nextSort(sort, gridColumn))}
                      >
                        <SortIcon direction={sortDirection} />
                      </HeaderButton>
                    )}
                    {onFiltersChange && (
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
                {openFilter === index && (
                  <ColumnFilterPopover
                    column={column}
                    initial={filter}
                    onApply={(f) => setColumnFilter(gridColumn, f)}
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
                <td key={j} className="relative border-r border-b border-ink-800/60 px-2 py-1">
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
