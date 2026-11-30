import type { ColumnRef } from "../../bindings";
import { isColumn, type GridColumn } from "../results/ResultGrid";

export function columnRef(column: GridColumn): ColumnRef {
  return { column: column.info.name, path: column.path };
}

/**
 * Columns in `order` come first in that order. The others, such as the columns of a foreign key
 * expanded after the order was saved, are placed right after the column they naturally follow.
 */
export function arrange(columns: GridColumn[], order: ColumnRef[]): GridColumn[] {
  const rank = (column: GridColumn) => order.findIndex((o) => isColumn(o, column));
  const result = columns.filter((c) => rank(c) >= 0).sort((a, b) => rank(a) - rank(b));
  columns.forEach((column, i) => {
    if (rank(column) >= 0) return;
    result.splice(i === 0 ? 0 : result.indexOf(columns[i - 1]) + 1, 0, column);
  });
  return result;
}

export function moveColumn(
  columns: GridColumn[],
  from: GridColumn,
  to: GridColumn,
  before: boolean,
): ColumnRef[] {
  const refs = columns.map(columnRef).filter((r) => !isColumn(r, from));
  refs.splice(refs.findIndex((r) => isColumn(r, to)) + (before ? 0 : 1), 0, columnRef(from));
  return refs;
}
