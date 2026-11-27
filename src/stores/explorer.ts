import { create } from "zustand";
import { commands, type TableInfo } from "../bindings";

export type Tree =
  | { status: "connecting" }
  | { status: "ready"; tables: TableInfo[] }
  | { status: "error"; error: string };

export type SelectedTable = { connectionId: string; schema: string; name: string };

type ExplorerState = {
  trees: Record<string, Tree>;
  selected: SelectedTable | null;
  open: (connectionId: string) => Promise<void>;
  close: (connectionId: string) => Promise<void>;
  refresh: (connectionId: string) => Promise<void>;
  select: (table: SelectedTable | null) => void;
};

export const useExplorer = create<ExplorerState>((set, get) => {
  const setTree = (connectionId: string, tree: Tree) =>
    set((s) => ({ trees: { ...s.trees, [connectionId]: tree } }));

  const loadTables = async (connectionId: string, connectFirst: boolean) => {
    setTree(connectionId, { status: "connecting" });
    try {
      if (connectFirst) await commands.connect(connectionId);
      setTree(connectionId, { status: "ready", tables: await commands.listTables(connectionId) });
    } catch (e) {
      setTree(connectionId, { status: "error", error: String(e) });
    }
  };

  return {
    trees: {},
    selected: null,
    open: (connectionId) => loadTables(connectionId, true),
    refresh: (connectionId) => loadTables(connectionId, false),
    close: async (connectionId) => {
      await commands.disconnect(connectionId);
      const trees = { ...get().trees };
      delete trees[connectionId];
      const selected = get().selected?.connectionId === connectionId ? null : get().selected;
      set({ trees, selected });
    },
    select: (selected) => set({ selected }),
  };
});
