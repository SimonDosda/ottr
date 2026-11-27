import { useEffect, useState } from "react";
import type { ConnectionProfile } from "./bindings";
import { ConnectionForm } from "./features/connections/ConnectionForm";
import { ConnectionList } from "./features/connections/ConnectionList";
import { useConnections } from "./stores/connections";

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
  const [editing, setEditing] = useState<Editing>(null);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <div className="flex h-full">
      <aside className="w-64 shrink-0 border-r border-zinc-800 bg-zinc-900/50">
        <ConnectionList
          profiles={profiles}
          selectedId={editing?.profile.id ?? null}
          onSelect={(profile) => setEditing({ profile, isNew: false })}
          onNew={() => setEditing({ profile: newProfile(), isNew: true })}
        />
      </aside>

      <main className="flex flex-1 overflow-y-auto">
        {editing ? (
          <ConnectionForm
            key={editing.profile.id}
            initial={editing.profile}
            isNew={editing.isNew}
            onClose={() => setEditing(null)}
          />
        ) : (
          <div className="m-auto text-zinc-500">Select a connection or create a new one.</div>
        )}
      </main>
    </div>
  );
}
