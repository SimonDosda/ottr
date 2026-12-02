import type { AskModel } from "../../src/features/table/sqlAssistant";
import { vscode } from "./vscodeApi";

/** What the extension sends back while a language model answers. */
export type ModelMessage = { type: "modelText"; id: number; text: string } | { type: "modelDone"; id: number; error?: string };

let nextId = 1;

/** Asks the language model VS Code offers, such as GitHub Copilot's, through the extension. */
export const askModel: AskModel = (prompt, onText, signal) => {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    const receive = (event: MessageEvent<ModelMessage>) => {
      const message = event.data;
      if (message.id !== id) return;
      if (message.type === "modelText") {
        onText(message.text);
        return;
      }
      window.removeEventListener("message", receive);
      if (message.error) reject(new Error(message.error));
      else resolve();
    };
    window.addEventListener("message", receive);
    signal.addEventListener("abort", () => vscode.postMessage({ type: "cancelModel", id }));
    vscode.postMessage({ type: "askModel", id, prompt });
  });
};
