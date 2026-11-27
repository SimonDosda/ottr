import type { ColumnInfo, Sort } from "../../bindings";

type Props = {
  columns: ColumnInfo[];
  rows: (string | null)[][];
  firstRowNumber: number;
  sort?: Sort | null;
  onSortChange?: (sort: Sort | null) => void;
};

function nextSort(current: Sort | null | undefined, column: string): Sort | null {
  if (current?.column !== column) return { column, descending: false };
  return current.descending ? null : { column, descending: true };
}

export function ResultGrid({ columns, rows, firstRowNumber, sort, onSortChange }: Props) {
  return (
    <table className="border-separate border-spacing-0 font-mono text-xs">
      <thead className="sticky top-0 z-10 bg-zinc-900">
        <tr>
          <th className="border-r border-b border-zinc-800 px-2 py-1" />
          {columns.map((column) => (
            <th
              key={column.name}
              onClick={onSortChange && (() => onSortChange(nextSort(sort, column.name)))}
              title={onSortChange && "Click to sort"}
              className={`border-r border-b border-zinc-800 px-2 py-1 text-left font-normal whitespace-nowrap ${
                onSortChange ? "cursor-pointer select-none hover:bg-zinc-800" : ""
              }`}
            >
              <div className="flex items-center gap-1.5 font-sans font-medium text-zinc-100">
                {column.name}
                {column.isPrimaryKey && (
                  <span className="rounded bg-amber-900/60 px-1 text-[10px] text-amber-300">PK</span>
                )}
                {sort?.column === column.name && (
                  <span className="text-sky-400">{sort.descending ? "↓" : "↑"}</span>
                )}
              </div>
              <div className="text-[11px] text-zinc-500">{column.dataType}</div>
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i} className="hover:bg-zinc-900">
            <td className="border-r border-b border-zinc-800/60 px-2 py-1 text-right text-zinc-600 select-none">
              {firstRowNumber + i}
            </td>
            {row.map((value, j) => (
              <td
                key={j}
                title={value ?? undefined}
                className="max-w-xs truncate border-r border-b border-zinc-800/60 px-2 py-1 whitespace-nowrap"
              >
                {value === null ? <span className="text-zinc-600 italic">NULL</span> : value}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
