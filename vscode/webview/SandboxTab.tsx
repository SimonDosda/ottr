import { useEffect } from "react";
import { SqlSandbox } from "../../src/features/sandbox/SqlSandbox";
import { useConnections } from "../../src/stores/connections";

/** A connection's SQL sandbox, in an editor tab of its own. */
export function SandboxTab({ connectionId }: { connectionId: string }) {
  const load = useConnections((s) => s.load);

  useEffect(() => {
    load();
  }, [load]);

  return (
    <main className="flex h-full min-w-0 overflow-y-auto">
      <SqlSandbox connectionId={connectionId} />
    </main>
  );
}
