import { vscode } from "./vscodeApi";

type Result = { type: "result"; id: number; ok?: unknown; error?: unknown };

const pending = new Map<number, { resolve: (value: unknown) => void; reject: (error: unknown) => void }>();
let nextId = 1;

window.addEventListener("message", (event: MessageEvent<Result>) => {
  const message = event.data;
  if (message.type !== "result") return;
  const request = pending.get(message.id);
  if (!request) return;
  pending.delete(message.id);
  if ("error" in message) request.reject(message.error);
  else request.resolve(message.ok);
});

export type InvokeOptions = Record<string, never>;

export function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  const id = nextId++;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve: resolve as (value: unknown) => void, reject });
    vscode.postMessage({ type: "invoke", id, cmd, args });
  });
}
