import { useEffect, useRef, useState } from "react";
import type { ConnectionProfile_Serialize } from "../../bindings";
import { useExplorer, type Tree } from "../../stores/explorer";
import { PlusIcon, SearchIcon } from "../results/icons";
import { Chevron, SchemaTree } from "../schema/SchemaTree";
import { PostgresIcon } from "./connectionColors";

type Props = {
  profiles: ConnectionProfile_Serialize[];
  editingId: string | null;
  onEdit: (profile: ConnectionProfile_Serialize) => void;
  onNew: () => void;
  onSelectTable: () => void;
};

const statusDot: Record<Tree["status"], string> = {
  connecting: "animate-pulse bg-ink-500",
  needsPassword: "bg-brand-400",
  ready: "bg-success-300",
  error: "bg-danger-400",
};

export function ConnectionList({ profiles, editingId, onEdit, onNew, onSelectTable }: Props) {
  const { trees, open, close, refresh, sandbox, openSandbox } = useExplorer();
  const [query, setQuery] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const focusSearch = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "k") {
        e.preventDefault();
        searchRef.current?.focus();
      }
    };
    document.addEventListener("keydown", focusSearch);
    return () => document.removeEventListener("keydown", focusSearch);
  }, []);

  return (
    <div className="flex h-full flex-col gap-3 px-2 py-3">
      <label className="flex h-8 items-center gap-2 rounded-lg border border-ink-800 bg-ink-950 px-2.5 text-ink-500 focus-within:border-brand-500">
        <SearchIcon />
        <input
          ref={searchRef}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => e.key === "Escape" && setQuery("")}
          placeholder="Find a table"
          className="min-w-0 flex-1 bg-transparent text-ink-100 outline-none placeholder:text-ink-500"
        />
        <kbd className="font-mono text-[11px] text-ink-600">⌘K</kbd>
      </label>

      {profiles.length === 0 ? (
        <p className="px-2 text-ink-500">No connections yet.</p>
      ) : (
        <ul className="-mx-2 flex-1 space-y-1 overflow-y-auto px-2">
          {profiles.map((profile) => {
            const tree = trees[profile.id];
            return (
              <li key={profile.id}>
                <div
                  className={`group flex items-center rounded-lg hover:bg-ink-800 ${
                    profile.id === editingId ? "bg-ink-800" : ""
                  }`}
                >
                  <button
                    onClick={() => (tree ? close(profile.id) : open(profile.id))}
                    className="flex min-w-0 flex-1 items-center gap-2 px-1.5 py-1.5 text-left"
                    title={`${profile.user}@${profile.host}:${profile.port}/${profile.database}`}
                  >
                    <Chevron open={!!tree} />
                    <PostgresIcon color={profile.color} />
                    <span className="truncate font-medium text-ink-100">{profile.name}</span>
                    {tree && <span className={`size-1.5 shrink-0 rounded-full ${statusDot[tree.status]}`} />}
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

                {tree?.status === "needsPassword" && (
                  <PasswordPrompt message={tree.message} onSubmit={(password) => open(profile.id, password)} />
                )}
                {tree?.status === "error" && (
                  <p className="py-1 pr-2 pl-7 text-xs break-words whitespace-pre-wrap text-danger-400">{tree.error}</p>
                )}
                {tree?.status === "ready" && (
                  <button
                    onClick={() => {
                      openSandbox(profile.id);
                      onSelectTable();
                    }}
                    title="Write and run any SQL on this connection"
                    className={`flex h-7 w-full min-w-0 items-center gap-2 rounded-md pr-2 pl-7 text-left ${
                      sandbox === profile.id ? "bg-brand-900 font-medium text-ink-50" : "text-ink-300 hover:bg-ink-800"
                    }`}
                  >
                    <span className={`font-mono text-[11px] ${sandbox === profile.id ? "text-brand-400" : "text-ink-500"}`}>
                      &gt;_
                    </span>
                    <span className="truncate">SQL sandbox</span>
                  </button>
                )}
                {tree?.status === "ready" && (
                  <SchemaTree
                    connectionId={profile.id}
                    tables={tree.tables}
                    views={tree.views}
                    query={query}
                    onSelect={onSelectTable}
                  />
                )}
              </li>
            );
          })}
        </ul>
      )}

      <button
        onClick={onNew}
        className="flex h-8 items-center gap-2 rounded-lg px-2.5 text-ink-400 hover:bg-ink-800 hover:text-ink-100"
      >
        <PlusIcon />
        New connection
      </button>
    </div>
  );
}

function PasswordPrompt({ message, onSubmit }: { message: string; onSubmit: (password: string) => void }) {
  const [password, setPassword] = useState("");
  return (
    <form
      className="flex flex-col gap-1.5 py-1 pr-2 pl-7"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit(password);
      }}
    >
      <p className="text-xs break-words whitespace-pre-wrap text-ink-400">{message}</p>
      <div className="flex gap-1.5">
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="Password"
          autoFocus
          className="h-7 min-w-0 flex-1 rounded-md border border-ink-700 bg-ink-900 px-2 text-xs text-ink-100 outline-none focus:border-brand-500"
        />
        <button
          type="submit"
          className="h-7 rounded-md bg-brand-600 px-2.5 text-xs font-medium text-white hover:bg-brand-500"
        >
          Connect
        </button>
      </div>
    </form>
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
