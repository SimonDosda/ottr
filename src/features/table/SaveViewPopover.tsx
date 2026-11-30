import { useEffect, useRef, useState } from "react";
import type { SavedView } from "../../bindings";

type Props = {
  /** The view being shown, which can be updated instead of saving a new one. */
  current?: SavedView;
  onSave: (name: string, asNew: boolean) => Promise<void>;
  onClose: () => void;
};

export function SaveViewPopover({ current, onSave, onClose }: Props) {
  const [name, setName] = useState(current?.name ?? "");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ref = useRef<HTMLFormElement>(null);

  useEffect(() => {
    const closeOnOutsideClick = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    return () => document.removeEventListener("mousedown", closeOnOutsideClick);
  }, [onClose]);

  const save = async (asNew: boolean) => {
    setSaving(true);
    setError(null);
    try {
      await onSave(name.trim(), asNew);
      onClose();
    } catch (e) {
      setError(String(e));
      setSaving(false);
    }
  };

  const disabled = saving || name.trim() === "";

  return (
    <form
      ref={ref}
      className="absolute top-full right-0 z-20 mt-1 flex w-64 flex-col gap-2 rounded border border-ink-700 bg-ink-900 p-2 font-sans shadow-xl"
      onKeyDown={(e) => e.key === "Escape" && onClose()}
      onSubmit={(e) => {
        e.preventDefault();
        if (!disabled) save(!current);
      }}
    >
      <input
        className="w-full rounded border border-ink-700 bg-ink-950 px-2 py-1 text-xs text-ink-100 outline-none focus:border-brand-500"
        value={name}
        placeholder="View name"
        onChange={(e) => setName(e.target.value)}
        autoFocus
      />
      {error && <p className="text-xs break-words text-danger-400">{error}</p>}
      <div className="flex justify-end gap-1.5">
        {current && (
          <button
            type="button"
            disabled={disabled}
            onClick={() => save(true)}
            className="rounded px-2 py-0.5 text-xs text-ink-300 hover:bg-ink-800 disabled:opacity-40"
          >
            Save as new
          </button>
        )}
        <button
          type="submit"
          disabled={disabled}
          className="rounded bg-brand-600 px-2 py-0.5 text-xs font-medium text-white hover:bg-brand-500 disabled:opacity-40"
        >
          {current ? "Update" : "Save"}
        </button>
      </div>
    </form>
  );
}
