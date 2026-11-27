import { useState } from "react";
import type { TableInfo, TableKind } from "../../bindings";
import { useExplorer } from "../../stores/explorer";

type Props = {
  connectionId: string;
  tables: TableInfo[];
  onSelect: () => void;
};

const kindLabel: Record<TableKind, string> = {
  table: "",
  view: "view",
  materializedView: "mat. view",
  foreignTable: "foreign",
};

export function SchemaTree({ connectionId, tables, onSelect }: Props) {
  const { selected, select } = useExplorer();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  if (tables.length === 0) {
    return <p className="py-1 pl-7 text-xs text-zinc-500">No tables.</p>;
  }

  const bySchema = new Map<string, TableInfo[]>();
  for (const table of tables) {
    const schemaTables = bySchema.get(table.schema);
    if (schemaTables) schemaTables.push(table);
    else bySchema.set(table.schema, [table]);
  }

  const toggle = (schema: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(schema)) next.add(schema);
      return next;
    });

  return (
    <ul>
      {[...bySchema].map(([schema, schemaTables]) => (
        <li key={schema}>
          <button
            onClick={() => toggle(schema)}
            className="flex w-full items-center gap-1 rounded py-0.5 pl-5 text-left text-zinc-400 hover:bg-zinc-800"
          >
            <Chevron open={!collapsed.has(schema)} />
            <span className="truncate">{schema}</span>
          </button>
          {!collapsed.has(schema) && (
            <ul>
              {schemaTables.map((table) => {
                const isSelected =
                  selected?.connectionId === connectionId &&
                  !selected.view &&
                  selected.schema === table.schema &&
                  selected.name === table.name;
                return (
                  <li key={table.name}>
                    <button
                      onClick={() => {
                        select({ connectionId, schema: table.schema, name: table.name });
                        onSelect();
                      }}
                      className={`flex w-full items-baseline gap-2 rounded py-0.5 pr-2 pl-10 text-left hover:bg-zinc-800 ${
                        isSelected ? "bg-sky-900/50 text-zinc-100" : "text-zinc-300"
                      }`}
                    >
                      <span className="truncate">{table.name}</span>
                      {kindLabel[table.kind] && (
                        <span className="shrink-0 text-xs text-zinc-500">{kindLabel[table.kind]}</span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </li>
      ))}
    </ul>
  );
}

export function Chevron({ open }: { open: boolean }) {
  return (
    <span className={`inline-block w-3 text-[10px] text-zinc-500 transition-transform ${open ? "rotate-90" : ""}`}>
      ▶
    </span>
  );
}
