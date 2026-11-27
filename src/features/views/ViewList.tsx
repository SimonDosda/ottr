import type { SavedView } from "../../bindings";
import { useExplorer } from "../../stores/explorer";

type Props = {
  views: SavedView[];
  onSelect: () => void;
};

export function ViewList({ views, onSelect }: Props) {
  const { selected, select, deleteView } = useExplorer();

  const open = (view: SavedView) => {
    select({ connectionId: view.connectionId, schema: view.schema, name: view.table, view });
    onSelect();
  };

  return (
    <ul className="mb-1 border-b border-zinc-800/60 pb-1">
      {views.map((view) => (
        <li key={view.id} className="group flex items-center">
          <button
            onClick={() => open(view)}
            title={`${view.schema}.${view.table}`}
            className={`flex min-w-0 flex-1 items-baseline gap-2 rounded py-0.5 pr-2 pl-5 text-left hover:bg-zinc-800 ${
              selected?.view?.id === view.id ? "bg-sky-900/50 text-zinc-100" : "text-zinc-300"
            }`}
          >
            <span className="shrink-0 text-[10px] text-sky-400/70">◆</span>
            <span className="truncate">{view.name}</span>
            <span className="shrink-0 text-xs text-zinc-500">{view.table}</span>
          </button>
          <button
            title="Delete view"
            onClick={() => deleteView(view)}
            className="invisible px-1.5 text-zinc-500 group-hover:visible hover:text-red-400"
          >
            ×
          </button>
        </li>
      ))}
    </ul>
  );
}
