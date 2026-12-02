import type { SavedView } from "../../src/bindings";
import type { SelectedTable } from "../../src/stores/explorer";

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

export const vscode = acquireVsCodeApi();

/** What the sidebar and table tabs tell the extension, besides calling the backend. */
export type Event =
  | { type: "openTable"; table: SelectedTable }
  | { type: "tableChanged"; table: SelectedTable }
  | { type: "viewDeleted"; view: SavedView }
  | { type: "connectionClosed"; connectionId: string };

/** What the extension passes on to them. */
export type Notice =
  | { type: "activeTable"; table: SelectedTable | null }
  | { type: "viewsChanged"; connectionId: string }
  | { type: "viewDeleted"; view: SavedView };

export const send = (event: Event) => vscode.postMessage(event);

export function listen(handle: (notice: Notice) => void) {
  window.addEventListener("message", (event: MessageEvent<Notice | { type: "result" }>) => {
    if (event.data.type !== "result") handle(event.data);
  });
}
