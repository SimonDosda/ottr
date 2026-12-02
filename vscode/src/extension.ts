import { readFileSync } from "node:fs";
import * as vscode from "vscode";

import { Server } from "./server";

const VIEW_TYPE = "ottr";

type Message =
  | { type: "invoke"; id: number; cmd: string; args?: unknown }
  | { type: "openUrl"; url: string };

/**
 * Follows VS Code's theme, which it marks with a class on `body`, instead of the system's. The
 * build turns the app's `light-dark()` colors into a pair of `--lightningcss-*` variables, which
 * it switches on `prefers-color-scheme`.
 */
const THEME_CSS = `
  body { padding: 0; }
  :root:has(body.vscode-dark), :root:has(body.vscode-high-contrast) {
    color-scheme: dark;
    --lightningcss-light: ;
    --lightningcss-dark: initial;
  }
  :root:has(body.vscode-light), :root:has(body.vscode-high-contrast-light) {
    color-scheme: light;
    --lightningcss-light: initial;
    --lightningcss-dark: ;
  }
`;

export function activate(context: vscode.ExtensionContext) {
  const log = vscode.window.createOutputChannel("OTTR");
  const binary = context.asAbsolutePath(process.platform === "win32" ? "bin/ottr-server.exe" : "bin/ottr-server");
  const server = new Server(binary, log);
  let panel: vscode.WebviewPanel | undefined;

  const show = (webviewPanel: vscode.WebviewPanel) => {
    panel = webviewPanel;
    setUp(context, webviewPanel, server);
    webviewPanel.onDidDispose(() => {
      if (panel === webviewPanel) panel = undefined;
    });
  };

  context.subscriptions.push(
    log,
    server,
    vscode.commands.registerCommand("ottr.open", () => {
      if (panel) {
        panel.reveal();
        return;
      }
      show(vscode.window.createWebviewPanel(VIEW_TYPE, "OTTR", vscode.ViewColumn.Active, webviewOptions(context)));
    }),
    vscode.window.registerWebviewPanelSerializer(VIEW_TYPE, {
      async deserializeWebviewPanel(webviewPanel) {
        show(webviewPanel);
      },
    }),
  );
}

function webviewOptions(context: vscode.ExtensionContext): vscode.WebviewPanelOptions & vscode.WebviewOptions {
  return {
    enableScripts: true,
    retainContextWhenHidden: true,
    localResourceRoots: [vscode.Uri.joinPath(context.extensionUri, "media")],
  };
}

function setUp(context: vscode.ExtensionContext, panel: vscode.WebviewPanel, server: Server) {
  const { webview } = panel;
  webview.options = webviewOptions(context);
  panel.iconPath = vscode.Uri.joinPath(context.extensionUri, "icon.png");
  webview.html = html(webview, vscode.Uri.joinPath(context.extensionUri, "media"));

  webview.onDidReceiveMessage((message: Message) => {
    switch (message.type) {
      case "invoke":
        server.request(message.cmd, message.args).then(
          (ok) => webview.postMessage({ type: "result", id: message.id, ok }),
          (error) => webview.postMessage({ type: "result", id: message.id, error }),
        );
        break;
      case "openUrl":
        vscode.env.openExternal(vscode.Uri.parse(message.url));
        break;
    }
  });
}

/** The app's built `index.html`, with its relative asset paths resolved from `media`. */
function html(webview: vscode.Webview, media: vscode.Uri) {
  const source = webview.cspSource;
  const csp = [
    "default-src 'none'",
    `script-src ${source}`,
    `style-src ${source} 'unsafe-inline'`,
    `font-src ${source} data:`,
    `img-src ${source} data:`,
  ].join("; ");
  const head = [
    `<base href="${webview.asWebviewUri(media)}/">`,
    `<meta http-equiv="Content-Security-Policy" content="${csp}">`,
    `<style>${THEME_CSS}</style>`,
  ].join("\n");
  return readFileSync(vscode.Uri.joinPath(media, "index.html").fsPath, "utf8").replace("<head>", `<head>\n${head}`);
}
