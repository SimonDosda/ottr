import { useEffect, useState } from "react";
import { commands, type ConnectionProfile_Serialize } from "../../src/bindings";
import { ConnectionForm, newProfile } from "../../src/features/connections/ConnectionForm";
import { ConnectionList } from "../../src/features/connections/ConnectionList";
import { useConnections } from "../../src/stores/connections";
import { useExplorer } from "../../src/stores/explorer";
import { listen, send } from "./vscodeApi";

type Editing = { profile: ConnectionProfile_Serialize; isNew: boolean } | null;

/** Tables open in tabs of their own, so the tree tells the extension instead of showing them. */
export function connectToTabs() {
  const { select, deleteView, close } = useExplorer.getState();
  useExplorer.setState({
    select: (table) => {
      select(table);
      if (table) send({ type: "openTable", table });
    },
    openSandbox: (connectionId) => send({ type: "openSandbox", connectionId }),
    deleteView: async (view) => {
      await deleteView(view);
      send({ type: "viewDeleted", view });
    },
    close: async (connectionId) => {
      await close(connectionId);
      send({ type: "connectionClosed", connectionId });
    },
  });

  listen(async (notice) => {
    switch (notice.type) {
      case "activeTable":
        useExplorer.setState({ selected: notice.table });
        break;
      case "viewsChanged": {
        const views = await commands.listViews(notice.connectionId);
        useExplorer.setState((s) => {
          const tree = s.trees[notice.connectionId];
          return tree?.status === "ready" ? { trees: { ...s.trees, [notice.connectionId]: { ...tree, views } } } : {};
        });
        break;
      }
    }
  });
}

export function Sidebar() {
  const { profiles, load } = useConnections();
  const [editing, setEditing] = useState<Editing>(null);

  useEffect(() => {
    load();
  }, [load]);

  if (editing) {
    return (
      <ConnectionForm
        key={editing.profile.id}
        initial={editing.profile}
        isNew={editing.isNew}
        onClose={() => setEditing(null)}
      />
    );
  }

  return (
    <ConnectionList
      profiles={profiles}
      editingId={null}
      onEdit={(profile) => setEditing({ profile, isNew: false })}
      onNew={() => setEditing({ profile: newProfile(), isNew: true })}
      onSelectTable={() => {}}
    />
  );
}
