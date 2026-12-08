import { readFileSync } from "node:fs";
import * as vscode from "vscode";

import { Server } from "./server";

/** As the app's `SelectedTable`, which the extension only passes along. */
type Table = { connectionId: string; schema: string; name: string; view?: { id: string; name: string } };

type Message =
  | { type: "invoke"; id: number; cmd: string; args?: unknown }
  | { type: "openUrl"; url: string }
  | { type: "openTable"; table: Table }
  | { type: "openSandbox"; connectionId: string }
  | { type: "tableChanged"; table: Table }
  | { type: "viewDeleted"; view: { id: string } }
  | { type: "connectionClosed"; connectionId: string }
  | { type: "askModel"; id: number; prompt: string }
  | { type: "cancelModel"; id: number };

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

const tableKey = (table: Table) => `${table.connectionId}/${table.schema}.${table.name}#${table.view?.id ?? ""}`;
const tableTitle = (table: Table) => table.view?.name ?? table.name;

export function activate(context: vscode.ExtensionContext) {
  const log = vscode.window.createOutputChannel("OTTR");
  const binary = context.asAbsolutePath(process.platform === "win32" ? "bin/ottr-server.exe" : "bin/ottr-server");
  const ottr = new Ottr(context, new Server(binary, log));

  context.subscriptions.push(
    log,
    ottr.server,
    vscode.window.registerWebviewViewProvider("ottr.connections", ottr, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    vscode.commands.registerCommand("ottr.open", () => vscode.commands.executeCommand("workbench.view.extension.ottr")),
  );
}

/** The connections in the sidebar, and a tab for each table opened from it. */
class Ottr implements vscode.WebviewViewProvider {
  private sidebar?: vscode.Webview;
  private tabs = new Map<string, { panel: vscode.WebviewPanel; table: Table }>();
  /** SQL sandbox tabs, by their connection. */
  private sandboxes = new Map<string, vscode.WebviewPanel>();

  constructor(
    private readonly context: vscode.ExtensionContext,
    readonly server: Server,
  ) {}

  resolveWebviewView(view: vscode.WebviewView) {
    this.sidebar = view.webview;
    this.setUp(view.webview, null);
    view.onDidDispose(() => {
      if (this.sidebar === view.webview) this.sidebar = undefined;
    });
  }

  private openTable(table: Table) {
    const open = this.tabs.get(tableKey(table));
    if (open) {
      open.panel.reveal();
      return;
    }
    const panel = vscode.window.createWebviewPanel("ottr.table", tableTitle(table), vscode.ViewColumn.Active, {
      retainContextWhenHidden: true,
    });
    const tab = { panel, table };
    this.tabs.set(tableKey(table), tab);
    this.setIcon(tab);
    this.setUp(panel.webview, { table });

    let active = true;
    panel.onDidChangeViewState(() => {
      active = panel.active;
      if (active) this.sidebar?.postMessage({ type: "activeTable", table: tab.table });
    });
    panel.onDidDispose(() => {
      this.tabs.delete(tableKey(tab.table));
      if (active) this.sidebar?.postMessage({ type: "activeTable", table: null });
    });
  }

  private async openSandbox(connectionId: string) {
    const open = this.sandboxes.get(connectionId);
    if (open) {
      open.reveal();
      return;
    }
    const panel = vscode.window.createWebviewPanel("ottr.sandbox", "SQL", vscode.ViewColumn.Active, {
      retainContextWhenHidden: true,
    });
    this.sandboxes.set(connectionId, panel);
    panel.onDidDispose(() => this.sandboxes.delete(connectionId));
    this.setUp(panel.webview, { sandbox: connectionId });
    const profiles = (await this.server.request("list_connections", undefined)) as { id: string; name: string }[];
    const name = profiles.find((profile) => profile.id === connectionId)?.name;
    if (name && this.sandboxes.get(connectionId) === panel) panel.title = `SQL · ${name}`;
  }

  /** A tab now shows another table or view, after saving a view or deleting the one it showed. */
  private tableChanged(panel: vscode.WebviewPanel, table: Table) {
    const tab = [...this.tabs.values()].find((t) => t.panel === panel);
    if (!tab) return;
    this.tabs.delete(tableKey(tab.table));
    tab.table = table;
    this.tabs.set(tableKey(table), tab);
    panel.title = tableTitle(table);
    this.setIcon(tab);
    this.sidebar?.postMessage({ type: "viewsChanged", connectionId: table.connectionId });
    if (panel.active) this.sidebar?.postMessage({ type: "activeTable", table });
  }

  /**
   * The sidebar's star for a saved view or grid for a table, in the color of the table's
   * connection. VS Code only shows a tab icon from the extension's own folder.
   */
  private async setIcon(tab: { panel: vscode.WebviewPanel; table: Table }) {
    const { table } = tab;
    const profiles = (await this.server.request("list_connections", undefined)) as { id: string; color: string }[];
    const color = profiles.find((profile) => profile.id === table.connectionId)?.color ?? "gray";
    const shape = table.view ? "star" : "table";
    const icon = vscode.Uri.joinPath(this.context.extensionUri, "resources", "tabs", `${shape}-${color}.svg`);
    if (tab.table === table && this.tabs.get(tableKey(table)) === tab) tab.panel.iconPath = icon;
  }

  private connectionSaved({ profile }: { profile: { id: string } }) {
    for (const tab of this.tabs.values()) {
      if (tab.table.connectionId === profile.id) this.setIcon(tab);
    }
  }

  private setUp(webview: vscode.Webview, tab: Tab | null) {
    const media = vscode.Uri.joinPath(this.context.extensionUri, "media");
    webview.options = { enableScripts: true, localResourceRoots: [media] };
    webview.html = html(webview, media, tab);
    const asking = new Map<number, vscode.CancellationTokenSource>();

    webview.onDidReceiveMessage((message: Message) => {
      switch (message.type) {
        case "invoke":
          this.server.request(message.cmd, message.args).then(
            (ok) => {
              webview.postMessage({ type: "result", id: message.id, ok });
              if (message.cmd === "save_connection") this.connectionSaved(message.args as { profile: { id: string } });
            },
            (error) => webview.postMessage({ type: "result", id: message.id, error }),
          );
          break;
        case "openUrl":
          vscode.env.openExternal(vscode.Uri.parse(message.url));
          break;
        case "openTable":
          this.openTable(message.table);
          break;
        case "openSandbox":
          this.openSandbox(message.connectionId);
          break;
        case "tableChanged": {
          const tab = [...this.tabs.values()].find((t) => t.panel.webview === webview);
          if (tab) this.tableChanged(tab.panel, message.table);
          break;
        }
        case "viewDeleted":
          for (const { panel } of this.tabs.values()) panel.webview.postMessage(message);
          break;
        case "connectionClosed":
          for (const { panel, table } of [...this.tabs.values()]) {
            if (table.connectionId === message.connectionId) panel.dispose();
          }
          this.sandboxes.get(message.connectionId)?.dispose();
          break;
        case "askModel": {
          const cancel = new vscode.CancellationTokenSource();
          asking.set(message.id, cancel);
          askModel(webview, message.id, message.prompt, cancel.token).finally(() => {
            asking.delete(message.id);
            cancel.dispose();
          });
          break;
        }
        case "cancelModel":
          asking.get(message.id)?.cancel();
          break;
      }
    });
  }
}

/** Streams the answer of the first of GitHub Copilot's models to the webview. */
async function askModel(webview: vscode.Webview, id: number, prompt: string, token: vscode.CancellationToken) {
  try {
    const [model] = await vscode.lm.selectChatModels({ vendor: "copilot" });
    if (!model) throw new Error("No language model is available. Sign in to GitHub Copilot in VS Code to ask for queries.");
    const response = await model.sendRequest(
      [vscode.LanguageModelChatMessage.User(prompt)],
      { justification: "OTTR writes SQL queries from what you ask, knowing your database's tables and columns." },
      token,
    );
    for await (const text of response.text) webview.postMessage({ type: "modelText", id, text });
    webview.postMessage({ type: "modelDone", id });
  } catch (error) {
    webview.postMessage({ type: "modelDone", id, error: error instanceof Error ? error.message : String(error) });
  }
}

/** What an editor tab shows: a table or saved view, or a connection's SQL sandbox. */
type Tab = { table: Table } | { sandbox: string };

/**
 * The app's built page, with its relative asset paths resolved from where it was built. A tab
 * gets its table, or its sandbox's connection, in an attribute of the root element.
 */
function html(webview: vscode.Webview, media: vscode.Uri, tab: Tab | null) {
  const page = vscode.Uri.joinPath(media, "vscode", "webview");
  const source = webview.cspSource;
  const csp = [
    "default-src 'none'",
    `script-src ${source}`,
    `style-src ${source} 'unsafe-inline'`,
    `font-src ${source} data:`,
    `img-src ${source} data:`,
  ].join("; ");
  const head = [
    `<base href="${webview.asWebviewUri(page)}/">`,
    `<meta http-equiv="Content-Security-Policy" content="${csp}">`,
    `<style>${THEME_CSS}</style>`,
  ].join("\n");
  const root = !tab
    ? `<html lang="en">`
    : "table" in tab
      ? `<html lang="en" data-ottr-table="${escapeAttribute(JSON.stringify(tab.table))}">`
      : `<html lang="en" data-ottr-sandbox="${escapeAttribute(tab.sandbox)}">`;
  return readFileSync(vscode.Uri.joinPath(page, "index.html").fsPath, "utf8")
    .replace(`<html lang="en">`, root)
    .replace("<head>", `<head>\n${head}`);
}

function escapeAttribute(text: string) {
  return text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
}
