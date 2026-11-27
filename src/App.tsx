import { useEffect, useState } from "react";
import type { ConnectionProfile } from "./bindings";
import { ConnectionForm } from "./features/connections/ConnectionForm";
import { ConnectionList } from "./features/connections/ConnectionList";
import { TableView } from "./features/table/TableView";
import { useConnections } from "./stores/connections";
import { useExplorer } from "./stores/explorer";

type Editing = { profile: ConnectionProfile; isNew: boolean } | null;

function newProfile(): ConnectionProfile {
  return {
    id: crypto.randomUUID(),
    name: "",
    host: "localhost",
    port: 5432,
    database: "postgres",
    user: "postgres",
    sslMode: "prefer",
  };
}

export default function App() {
  const { profiles, load } = useConnections();
  const selectedTable = useExplorer((s) => s.selected);
  const [editing, setEditing] = useState<Editing>(null);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="flex h-full">
      <aside className="w-64 shrink-0 border-r border-zinc-800 bg-zinc-900/50">
        <ConnectionList
          profiles={profiles}
          editingId={editing?.profile.id ?? null}
          onEdit={(profile) => setEditing({ profile, isNew: false })}
          onNew={() => setEditing({ profile: newProfile(), isNew: true })}
          onSelectTable={() => setEditing(null)}
        />
      </aside>

      <main className="flex min-w-0 flex-1 overflow-y-auto">
        {editing ? (
          <ConnectionForm
            key={editing.profile.id}
            initial={editing.profile}
            isNew={editing.isNew}
            onClose={() => setEditing(null)}
          />
        ) : selectedTable ? (
          <TableView
            key={`${selectedTable.connectionId}/${selectedTable.schema}.${selectedTable.name}#${selectedTable.view?.id ?? ""}`}
            table={selectedTable}
          />
        ) : (
          <div className="m-auto text-zinc-500">Open a connection and pick a table.</div>
        )}
      </main>
    </div>
  );
}
