import type { ConnectionProfile } from "../../bindings";
import { useExplorer } from "../../stores/explorer";
import { Chevron, SchemaTree } from "../schema/SchemaTree";
import { ViewList } from "../views/ViewList";

type Props = {
  profiles: ConnectionProfile[];
  editingId: string | null;
  onEdit: (profile: ConnectionProfile) => void;
  onNew: () => void;
  onSelectTable: () => void;
};

export function ConnectionList({ profiles, editingId, onEdit, onNew, onSelectTable }: Props) {
  const { trees, open, close, refresh } = useExplorer();

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between px-3 py-2">
        <span className="text-xs font-semibold tracking-wide text-zinc-400 uppercase">
          Connections
        </span>
        <button
          onClick={onNew}
          className="rounded px-2 py-0.5 text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          title="New connection"
        >
          +
        </button>
      </div>

      {profiles.length === 0 ? (
        <p className="px-3 py-2 text-zinc-500">No connections yet.</p>
      ) : (
        <ul className="flex-1 overflow-y-auto px-1 pb-2">
          {profiles.map((profile) => {
            const tree = trees[profile.id];
            return (
              <li key={profile.id}>
                <div
                  className={`group flex items-center rounded hover:bg-zinc-800 ${
                    profile.id === editingId ? "bg-zinc-800" : ""
                  }`}
                >
                  <button
                    onClick={() => (tree ? close(profile.id) : open(profile.id))}
                    className="flex min-w-0 flex-1 items-center gap-1 px-1 py-1.5 text-left"
                    title={`${profile.user}@${profile.host}:${profile.port}/${profile.database}`}
                  >
                    <Chevron open={!!tree} />
                    <span className="truncate text-zinc-100">{profile.name}</span>
                    {tree?.status === "connecting" && (
                      <span className="text-xs text-zinc-500">…</span>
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
                  <p className="py-1 pr-2 pl-5 text-xs break-words text-red-400">{tree.error}</p>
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
      className="invisible px-1.5 text-zinc-500 group-hover:visible hover:text-zinc-100"
    >
      {children}
    </button>
  );
}
