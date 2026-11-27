import type { ConnectionProfile } from "../../bindings";

type Props = {
  profiles: ConnectionProfile[];
  selectedId: string | null;
  onSelect: (profile: ConnectionProfile) => void;
  onNew: () => void;
};

export function ConnectionList({ profiles, selectedId, onSelect, onNew }: Props) {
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
        <ul className="flex-1 overflow-y-auto px-1">
          {profiles.map((profile) => (
            <li key={profile.id}>
              <button
                onClick={() => onSelect(profile)}
                className={`w-full rounded px-2 py-1.5 text-left hover:bg-zinc-800 ${
                  profile.id === selectedId ? "bg-zinc-800" : ""
                }`}
              >
                <div className="truncate text-zinc-100">{profile.name}</div>
                <div className="truncate text-xs text-zinc-500">
                  {profile.user}@{profile.host}:{profile.port}/{profile.database}
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
