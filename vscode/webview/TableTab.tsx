import { useEffect } from "react";
import { TableView } from "../../src/features/table/TableView";
import { useConnections } from "../../src/stores/connections";
import { useExplorer, type SelectedTable } from "../../src/stores/explorer";
import { askModel } from "./languageModel";
import { listen, send } from "./vscodeApi";

export function connectToSidebar(table: SelectedTable) {
  const { saveView } = useExplorer.getState();
  useExplorer.setState({
    selected: table,
    saveView: async (view) => {
      await saveView(view);
      send({ type: "tableChanged", table: useExplorer.getState().selected! });
    },
  });

  listen((notice) => {
    const { selected } = useExplorer.getState();
    if (notice.type === "viewDeleted" && selected?.view?.id === notice.view.id) {
      const table = { ...selected, view: undefined };
      useExplorer.setState({ selected: table });
      send({ type: "tableChanged", table });
    }
  });
}

/** One table or saved view, in an editor tab of its own. */
export function TableTab() {
  const load = useConnections((s) => s.load);
  const table = useExplorer((s) => s.selected);

  useEffect(() => {
    load();
  }, [load]);

  if (!table) return null;
  return (
    <main className="flex h-full min-w-0 overflow-y-auto">
      <TableView key={`${table.schema}.${table.name}#${table.view?.id ?? ""}`} table={table} ask={askModel} />
    </main>
  );
}
