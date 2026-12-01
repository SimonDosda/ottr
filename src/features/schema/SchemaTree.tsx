import { useState } from "react";
import type { SavedView, TableInfo, TableKind } from "../../bindings";
import { useExplorer } from "../../stores/explorer";
import { StarIcon, TableIcon } from "../results/icons";

type Props = {
  connectionId: string;
  tables: TableInfo[];
  views: SavedView[];
  /** Only tables and views whose name contains it are listed, with every schema open. */
  query: string;
  onSelect: () => void;
};

const kindLabel: Record<TableKind, string> = {
  table: "",
  view: "view",
  materializedView: "mat. view",
  foreignTable: "foreign",
};

const VIEWS_GROUP = "\0views";

const itemClass = (isSelected: boolean) =>
  `flex h-7 min-w-0 flex-1 items-center gap-2 rounded-md pr-2 pl-9 text-left ${
    isSelected ? "bg-brand-900 font-medium text-ink-50" : "text-ink-300 hover:bg-ink-800"
  }`;

export function SchemaTree({ connectionId, tables, views, query, onSelect }: Props) {
  const { selected, select, deleteView } = useExplorer();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const needle = query.trim().toLowerCase();
  const matches = (name: string) => !needle || name.toLowerCase().includes(needle);

  const shownViews = views.filter((v) => matches(v.name));
  const bySchema = new Map<string, TableInfo[]>();
  for (const table of tables) {
    if (!matches(table.name)) continue;
    const schemaTables = bySchema.get(table.schema);
    if (schemaTables) schemaTables.push(table);
    else bySchema.set(table.schema, [table]);
  }

  if (shownViews.length === 0 && bySchema.size === 0) {
    return <p className="py-1 pl-7 text-xs text-ink-500">{needle ? "Nothing matches." : "No tables."}</p>;
  }

  /** Groups are schemas, plus the saved views under a key no schema name can be. */
  const toggle = (group: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (!next.delete(group)) next.add(group);
      return next;
    });
  const isOpen = (group: string) => !!needle || !collapsed.has(group);

  const openTable = (table: TableInfo) => {
    select({ connectionId, schema: table.schema, name: table.name });
    onSelect();
  };

  const openView = (view: SavedView) => {
    select({ connectionId, schema: view.schema, name: view.table, view });
    onSelect();
  };

  return (
    <ul>
      {shownViews.length > 0 && (
        <li>
          <GroupHeading label="Saved views" count={shownViews.length} onClick={() => toggle(VIEWS_GROUP)} />
          {isOpen(VIEWS_GROUP) && (
            <ul>
              {shownViews.map((view) => (
                <li key={view.id} className="group flex items-center">
                  <button
                    onClick={() => openView(view)}
                    title={`Saved view of ${view.schema}.${view.table}`}
                    className={itemClass(selected?.view?.id === view.id)}
                  >
                    <StarIcon className="size-3.5 text-key" />
                    <span className="truncate">{view.name}</span>
                  </button>
                  <button
                    title="Delete view"
                    onClick={() => deleteView(view)}
                    className="invisible px-1.5 text-ink-500 group-hover:visible hover:text-danger-400"
                  >
                    ×
                  </button>
                </li>
              ))}
            </ul>
          )}
        </li>
      )}
      {[...bySchema].map(([schema, schemaTables]) => (
        <li key={schema}>
          <GroupHeading label={schema} count={schemaTables.length} onClick={() => toggle(schema)} />
          {isOpen(schema) && (
            <ul>
              {schemaTables.map((table) => {
                const isSelected =
                  selected?.connectionId === connectionId &&
                  !selected.view &&
                  selected.schema === table.schema &&
                  selected.name === table.name;
                return (
                  <li key={table.name} className="flex">
                    <button onClick={() => openTable(table)} className={itemClass(isSelected)}>
                      <TableIcon className={`size-3.5 ${isSelected ? "text-brand-400" : "text-ink-500"}`} />
                      <span className="truncate">{table.name}</span>
                      {kindLabel[table.kind] && (
                        <span className="ml-auto shrink-0 text-xs font-normal text-ink-500">
                          {kindLabel[table.kind]}
                        </span>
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

function GroupHeading({ label, count, onClick }: { label: string; count: number; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      className="flex w-full items-center gap-1 rounded-md py-1 pr-2 pl-7 text-left text-[11px] font-semibold tracking-wider text-ink-400 uppercase hover:text-ink-200"
    >
      <span className="truncate">{label}</span>
      <span className="ml-auto font-normal tabular-nums">{count}</span>
    </button>
  );
}

export function Chevron({ open }: { open: boolean }) {
  return (
    <span className={`inline-block w-3 text-[10px] text-ink-500 transition-transform ${open ? "rotate-90" : ""}`}>
      ▶
    </span>
  );
}
