import { openUrl } from "@tauri-apps/plugin-opener";
import { useEffect, useState } from "react";
import type { ConnectionProfile_Serialize } from "./bindings";
import { ConnectionForm } from "./features/connections/ConnectionForm";
import { ConnectionList } from "./features/connections/ConnectionList";
import { EmptyState } from "./features/layout/EmptyState";
import { ResizablePanel } from "./features/layout/ResizablePanel";
import { UpdateNotice } from "./features/layout/UpdateNotice";
import { TableView } from "./features/table/TableView";
import { useConnections } from "./stores/connections";
import { useExplorer } from "./stores/explorer";

type Editing = { profile: ConnectionProfile_Serialize; isNew: boolean } | null;

function newProfile(): ConnectionProfile_Serialize {
  return {
    id: crypto.randomUUID(),
    name: "",
    host: "localhost",
    port: 5432,
    database: "postgres",
    user: "postgres",
    sslMode: "prefer",
    color: "blue",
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
      <ResizablePanel
        side="left"
        storageKey="sidebarWidth"
        defaultWidth={256}
        minWidth={180}
        maxWidth={600}
        className="border-r border-ink-800 bg-ink-900/50"
      >
        <ConnectionList
          profiles={profiles}
          editingId={editing?.profile.id ?? null}
          onEdit={(profile) => setEditing({ profile, isNew: false })}
          onNew={() => setEditing({ profile: newProfile(), isNew: true })}
          onSelectTable={() => setEditing(null)}
        />
      </ResizablePanel>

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
          <EmptyState
            title="Databases. Made delightful."
            hint={
              profiles.length === 0
                ? "Add a connection to start exploring."
                : "Open a connection and pick a table."
            }
          >
            <button
              type="button"
              onClick={() => openUrl("https://ko-fi.com/cottr")}
              className="mt-6 rounded-full px-3 py-1 text-xs text-ink-500 hover:bg-ink-800 hover:text-ink-200"
            >
              ☕ Enjoying OTTR? Buy me a coffee
            </button>
          </EmptyState>
        )}
      </main>
      <UpdateNotice />
    </div>
  );
}
