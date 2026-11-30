import type { ColumnRef } from "../../bindings";
import { isColumn, type GridColumn } from "../results/ResultGrid";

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
