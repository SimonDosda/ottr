import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import { useEffect, useState } from "react";

export function UpdateNotice() {
  const [readyVersion, setReadyVersion] = useState<string | null>(null);

  useEffect(() => {
    if (import.meta.env.DEV) return;
    check()
      .then(async (update) => {
        if (!update) return;
        await update.downloadAndInstall();
        setReadyVersion(update.version);
      })
      .catch((error) => console.warn("Update check failed", error));
  }, []);

  if (!readyVersion) return null;

  return (
    <div className="fixed right-4 bottom-4 flex items-center gap-3 rounded-lg border border-ink-700 bg-ink-900 px-4 py-2 text-sm text-ink-200 shadow-lg">
      OTTR {readyVersion} is ready.
      <button
        type="button"
        onClick={() => relaunch()}
        className="rounded-md bg-brand-600 px-2.5 py-1 text-xs font-medium text-white hover:bg-brand-500"
      >
        Restart
      </button>
    </div>
  );
}
