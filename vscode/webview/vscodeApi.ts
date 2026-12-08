import type { SavedView } from "../../src/bindings";
import type { SelectedTable } from "../../src/stores/explorer";
import type { ModelMessage } from "./languageModel";

declare function acquireVsCodeApi(): { postMessage(message: unknown): void };

export const vscode = acquireVsCodeApi();

/** What the sidebar and table tabs tell the extension, besides calling the backend. */
export type Event =
  | { type: "openTable"; table: SelectedTable }
  | { type: "openSandbox"; connectionId: string }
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
  window.addEventListener("message", (event: MessageEvent<Notice | ModelMessage | { type: "result" }>) => {
    const { data } = event;
    if (data.type !== "result" && data.type !== "modelText" && data.type !== "modelDone") handle(data);
  });
}
