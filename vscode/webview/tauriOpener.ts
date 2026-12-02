import { vscode } from "./vscodeApi";

export async function openUrl(url: string) {
  vscode.postMessage({ type: "openUrl", url });
}
