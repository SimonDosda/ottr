import type { ColumnInfo } from "../../bindings";

type Props = {
  columns: ColumnInfo[];
  rows: (string | null)[][];
  firstRowNumber: number;
};

export function ResultGrid({ columns, rows, firstRowNumber }: Props) {
  return (
    <table className="border-separate border-spacing-0 font-mono text-xs">
      <thead className="sticky top-0 z-10 bg-zinc-900">
        <tr>
          <th className="border-r border-b border-zinc-800 px-2 py-1" />
          {columns.map((column) => (
            <th
              key={column.name}
              className="border-r border-b border-zinc-800 px-2 py-1 text-left font-normal whitespace-nowrap"
            >
              <div className="flex items-center gap-1.5 font-sans font-medium text-zinc-100">
                {column.name}
                {column.isPrimaryKey && (
                  <span className="rounded bg-amber-900/60 px-1 text-[10px] text-amber-300">PK</span>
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
