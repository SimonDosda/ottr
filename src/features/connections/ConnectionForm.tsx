import { useState, type ReactNode } from "react";
import {
  commands,
  type ConnectionColor,
  type ConnectionProfile_Serialize,
  type SslMode,
} from "../../bindings";
import { useConnections } from "../../stores/connections";
import { useExplorer } from "../../stores/explorer";
import { connectionColors } from "./connectionColors";

type Props = {
  initial: ConnectionProfile_Serialize;
  isNew: boolean;
  onClose: () => void;
};

type Status = { kind: "ok" | "error" | "pending"; text: string } | null;

export function newProfile(): ConnectionProfile_Serialize {
  return {
    id: crypto.randomUUID(),
    name: "",
    host: "localhost",
    port: 5432,
    database: "postgres",
    user: "postgres",
    sslMode: "prefer",
    color: "blue",
    savePassword: true,
  };
}

const inputClass =
  "w-full rounded border border-ink-700 bg-ink-900 px-2 py-1.5 text-ink-100 outline-none focus:border-brand-500";

export function ConnectionForm({ initial, isNew, onClose }: Props) {
  const { save, remove } = useConnections();
  const closeTree = useExplorer((s) => s.close);
  const openTree = useExplorer((s) => s.open);
  const [profile, setProfile] = useState(initial);
  const isOpen = useExplorer((s) => profile.id in s.trees);
  const [password, setPassword] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);

  const update = <K extends keyof ConnectionProfile_Serialize>(
    key: K,
    value: ConnectionProfile_Serialize[K],
  ) =>
    setProfile((p) => ({ ...p, [key]: value }));

  const isValid =
    profile.name.trim() !== "" &&
    profile.host.trim() !== "" &&
    profile.user.trim() !== "" &&
    profile.database.trim() !== "" &&
    profile.port > 0;

  async function run(pendingText: string, action: () => Promise<string | void>) {
    setStatus({ kind: "pending", text: pendingText });
    try {
      const message = await action();
      setStatus(message ? { kind: "ok", text: message } : null);
    } catch (e) {
      setStatus({ kind: "error", text: String(e) });
    }
  }

  const test = () => run("Connecting…", () => commands.testConnection(profile, password));

  const submit = () =>
    run("Saving…", async () => {
      await save(profile, password);
      onClose();
      if (isNew || isOpen) openTree(profile.id);
    });

  const handleDelete = () =>
    run("Deleting…", async () => {
      await closeTree(profile.id);
      await remove(profile.id);
      onClose();
    });

  return (
    <form
      className="mx-auto flex w-full max-w-lg flex-col gap-4 p-8"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <h1 className="text-lg font-semibold text-ink-100">
        {isNew ? "New connection" : profile.name || "Connection"}
      </h1>

      <Field label="Name">
        <input
          className={inputClass}
          value={profile.name}
          onChange={(e) => update("name", e.target.value)}
          autoFocus
        />
      </Field>

      <Field label="Color">
        <div className="flex gap-2">
          {(Object.entries(connectionColors) as [ConnectionColor, string][]).map(([color, hex]) => (
            <button
              key={color}
              type="button"
              title={color}
              onClick={() => update("color", color)}
              style={{ backgroundColor: hex }}
              className={`size-5 rounded-full ${
                profile.color === color ? "ring-2 ring-ink-100 ring-offset-2 ring-offset-ink-950" : ""
              }`}
            />
          ))}
        </div>
      </Field>

      <div className="grid grid-cols-[1fr_6rem] gap-3">
        <Field label="Host">
          <input
            className={inputClass}
            value={profile.host}
            onChange={(e) => update("host", e.target.value)}
          />
        </Field>
        <Field label="Port">
          <input
            className={inputClass}
            type="number"
            min={1}
            max={65535}
            value={profile.port}
            onChange={(e) => update("port", Number(e.target.value))}
          />
        </Field>
      </div>

      <Field label="Database">
        <input
          className={inputClass}
          value={profile.database}
          onChange={(e) => update("database", e.target.value)}
        />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label="User">
          <input
            className={inputClass}
            value={profile.user}
            onChange={(e) => update("user", e.target.value)}
          />
        </Field>
        <Field label="Password">
          <input
            className={inputClass}
            type="password"
            value={password ?? ""}
            placeholder={
              !profile.savePassword ? "Asked when connecting" : isNew ? "Or from ~/.pgpass" : "Unchanged"
            }
            onChange={(e) => setPassword(e.target.value)}
          />
        </Field>
      </div>

      <label className="-mt-2 flex items-center gap-2 text-xs text-ink-400">
        <input
          type="checkbox"
          checked={profile.savePassword}
          onChange={(e) => update("savePassword", e.target.checked)}
          className="accent-brand-500"
        />
        Save password on this computer
      </label>

      <Field label="SSL">
        <select
          className={inputClass}
          value={profile.sslMode}
          onChange={(e) => update("sslMode", e.target.value as SslMode)}
        >
          <option value="disable">Disable</option>
          <option value="prefer">Prefer</option>
          <option value="require">Require</option>
        </select>
      </Field>

      {status && (
        <p
          className={`rounded px-3 py-2 text-xs break-words whitespace-pre-wrap ${
            status.kind === "error"
              ? "bg-danger-950 text-danger-300"
              : status.kind === "ok"
                ? "bg-success-950 text-success-300"
                : "bg-ink-900 text-ink-400"
          }`}
        >
          {status.text}
        </p>
      )}

      <div className="flex items-center gap-2">
        {!isNew && (
          <button
            type="button"
            onClick={() => (confirmingDelete ? handleDelete() : setConfirmingDelete(true))}
            onBlur={() => setConfirmingDelete(false)}
            className="rounded px-3 py-1.5 text-danger-400 hover:bg-danger-950"
          >
            {confirmingDelete ? "Click again to delete" : "Delete"}
          </button>
        )}
        <div className="flex-1" />
        <button
          type="button"
          onClick={onClose}
          className="rounded px-3 py-1.5 text-ink-400 hover:bg-ink-800"
        >
          Cancel
        </button>
        <button
          type="button"
          onClick={test}
          disabled={!isValid || status?.kind === "pending"}
          className="rounded border border-ink-700 px-3 py-1.5 hover:bg-ink-800 disabled:opacity-40"
        >
          Test
        </button>
        <button
          type="submit"
          disabled={!isValid || status?.kind === "pending"}
          className="rounded bg-brand-600 px-3 py-1.5 font-medium text-white hover:bg-brand-500 disabled:opacity-40"
        >
          Save
        </button>
      </div>
    </form>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-ink-400">{label}</span>
      {children}
    </label>
  );
}
