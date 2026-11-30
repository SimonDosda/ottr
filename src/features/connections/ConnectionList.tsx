import type { ConnectionProfile_Serialize } from "../../bindings";
import { useExplorer } from "../../stores/explorer";
import { Chevron, SchemaTree } from "../schema/SchemaTree";
import { ViewList } from "../views/ViewList";
import { PostgresIcon } from "./connectionColors";

type Props = {
  profiles: ConnectionProfile_Serialize[];
  editingId: string | null;
  onEdit: (profile: ConnectionProfile_Serialize) => void;
  onNew: () => void;
  onSelectTable: () => void;
};

export function ConnectionList({ profiles, editingId, onEdit, onNew, onSelectTable }: Props) {
  const { trees, open, close, refresh } = useExplorer();

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between px-3 py-2">
        <span className="text-xs font-semibold tracking-wide text-ink-400 uppercase">
          Connections
        </span>
        <button
          onClick={onNew}
          className="rounded px-2 py-0.5 text-ink-400 hover:bg-ink-800 hover:text-ink-100"
          title="New connection"
        >
          +
        </button>
      </div>

      {profiles.length === 0 ? (
        <p className="px-3 py-2 text-ink-500">No connections yet.</p>
      ) : (
        <ul className="flex-1 overflow-y-auto px-1 pb-2">
          {profiles.map((profile) => {
            const tree = trees[profile.id];
            return (
              <li key={profile.id}>
                <div
                  className={`group flex items-center rounded hover:bg-ink-800 ${
                    profile.id === editingId ? "bg-ink-800" : ""
                  }`}
                >
                  <button
                    onClick={() => (tree ? close(profile.id) : open(profile.id))}
                    className="flex min-w-0 flex-1 items-center gap-1.5 px-1 py-1.5 text-left"
                    title={`${profile.user}@${profile.host}:${profile.port}/${profile.database}`}
                  >
                    <Chevron open={!!tree} />
                    <PostgresIcon color={profile.color} />
                    <span className="truncate text-ink-100">{profile.name}</span>
                    {tree?.status === "connecting" && (
                      <span className="text-xs text-ink-500">…</span>
                    )}
                  </button>
                  {tree?.status === "ready" && (
                    <IconButton title="Refresh" onClick={() => refresh(profile.id)}>
                      ↻
                    </IconButton>
                  )}
                  <IconButton title="Edit connection" onClick={() => onEdit(profile)}>
                    ✎
                  </IconButton>
                </div>

                {tree?.status === "error" && (
                  <p className="py-1 pr-2 pl-5 text-xs break-words whitespace-pre-wrap text-danger-400">{tree.error}</p>
                )}
                {tree?.status === "ready" && tree.views.length > 0 && (
                  <ViewList views={tree.views} onSelect={onSelectTable} />
                )}
                {tree?.status === "ready" && (
                  <SchemaTree
                    connectionId={profile.id}
                    tables={tree.tables}
                    onSelect={onSelectTable}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function IconButton({
  title,
  onClick,
  children,
}: {
  title: string;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      title={title}
      onClick={onClick}
      className="invisible px-1.5 text-ink-500 group-hover:visible hover:text-ink-100"
    >
      {children}
    </button>
  );
}
