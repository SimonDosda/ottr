import type { StatementResult_Serialize as StatementResult } from "../../bindings";

/** Where a connection's sandbox keeps what was written in it. */
export const sandboxDraftKey = (connectionId: string) => `sandbox:${connectionId}`;

/** The selected text when there is some, else the whole draft. */
export const sqlToRun = (draft: string, selected: string) => (selected.trim() === "" ? draft : selected);

const plural = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;

export function resultLabel(result: StatementResult) {
  if (result.columns !== null) return plural(result.rowCount, "row");
  return result.rowCount === 0 ? "Done" : `${plural(result.rowCount, "row")} affected`;
}

/** The last statement that returned rows, which is usually the one the run was for, else the last. */
export function shownFirst(results: StatementResult[]) {
  for (let i = results.length - 1; i >= 0; i--) if (results[i].columns !== null) return i;
  return results.length - 1;
}
