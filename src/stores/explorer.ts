import { create } from "zustand";
import { commands, type SavedView, type TableColumn, type TableInfo } from "../bindings";

export type Tree =
  | { status: "connecting" }
  | { status: "needsPassword"; message: string }
  | { status: "ready"; tables: TableInfo[]; views: SavedView[] }
  | { status: "error"; error: string };

export type SelectedTable = { connectionId: string; schema: string; name: string; view?: SavedView };

type ExplorerState = {
  trees: Record<string, Tree>;
  columns: Record<string, TableColumn[]>;
  selected: SelectedTable | null;
  /** The connection whose SQL sandbox is open, in place of a table. */
  sandbox: string | null;
  /** Connects with `password` when given, else with the one OTTR knows, or asks for one. */
  open: (connectionId: string, password?: string) => Promise<void>;
  close: (connectionId: string) => Promise<void>;
  refresh: (connectionId: string) => Promise<void>;
  loadColumns: (connectionId: string) => Promise<void>;
  select: (table: SelectedTable | null) => void;
  openSandbox: (connectionId: string) => void;
  saveView: (view: SavedView) => Promise<void>;
  deleteView: (view: SavedView) => Promise<void>;
};

const byName = (a: SavedView, b: SavedView) =>
  a.name.localeCompare(b.name, undefined, { sensitivity: "base" });

export const useExplorer = create<ExplorerState>((set, get) => {
  const loadingColumns = new Map<string, Promise<void>>();

  const forgetColumns = (connectionId: string) => {
    loadingColumns.delete(connectionId);
    const columns = { ...get().columns };
    delete columns[connectionId];
    set({ columns });
  };

  const setTree = (connectionId: string, tree: Tree) =>
    set((s) => ({ trees: { ...s.trees, [connectionId]: tree } }));

  const updateViews = (connectionId: string, change: (views: SavedView[]) => SavedView[]) => {
    const tree = get().trees[connectionId];
    if (tree?.status === "ready") setTree(connectionId, { ...tree, views: change(tree.views) });
  };

  const loadTree = async (connectionId: string, connectFirst: boolean, password?: string) => {
    setTree(connectionId, { status: "connecting" });
    forgetColumns(connectionId);
    try {
      if (connectFirst) {
        const outcome = await commands.connect(connectionId, password ?? null);
        if (outcome.status === "passwordNeeded") {
          setTree(connectionId, { status: "needsPassword", message: outcome.message });
          return;
        }
      }
      const [tables, views] = await Promise.all([
        commands.listTables(connectionId),
        commands.listViews(connectionId),
      ]);
      setTree(connectionId, { status: "ready", tables, views });
    } catch (e) {
      setTree(connectionId, { status: "error", error: String(e) });
    }
  };

  return {
    trees: {},
    columns: {},
    selected: null,
    sandbox: null,
    open: (connectionId, password) => loadTree(connectionId, true, password),
    refresh: (connectionId) => loadTree(connectionId, false),
    loadColumns: (connectionId) => {
      let loading = loadingColumns.get(connectionId);
      if (!loading) {
        loading = commands.listColumns(connectionId).then(
          (columns) => {
            if (loadingColumns.get(connectionId) === loading)
              set((s) => ({ columns: { ...s.columns, [connectionId]: columns } }));
          },
          () => {
            if (loadingColumns.get(connectionId) === loading) loadingColumns.delete(connectionId);
          },
        );
        loadingColumns.set(connectionId, loading);
      }
      return loading;
    },
    close: async (connectionId) => {
      await commands.disconnect(connectionId);
      forgetColumns(connectionId);
      const trees = { ...get().trees };
      delete trees[connectionId];
      const selected = get().selected?.connectionId === connectionId ? null : get().selected;
      const sandbox = get().sandbox === connectionId ? null : get().sandbox;
      set({ trees, selected, sandbox });
    },
    select: (selected) => set({ selected, sandbox: null }),
    openSandbox: (sandbox) => set({ sandbox, selected: null }),
    saveView: async (view) => {
      await commands.saveView(view);
      updateViews(view.connectionId, (views) =>
        [...views.filter((v) => v.id !== view.id), view].sort(byName),
      );
      set({
        selected: { connectionId: view.connectionId, schema: view.schema, name: view.table, view },
      });
    },
    deleteView: async (view) => {
      await commands.deleteView(view.id);
      updateViews(view.connectionId, (views) => views.filter((v) => v.id !== view.id));
      const { selected } = get();
      if (selected?.view?.id === view.id) set({ selected: { ...selected, view: undefined } });
    },
  };
});
