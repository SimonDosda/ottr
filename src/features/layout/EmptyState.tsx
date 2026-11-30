import otter from "../../assets/otter.svg";

export function EmptyState({ title, hint }: { title: string; hint: string }) {
  return (
    <div className="m-auto flex flex-col items-center gap-1 text-center">
      <img src={otter} alt="" className="mb-3 size-36 select-none" draggable={false} />
      <p className="text-base font-medium text-ink-100">{title}</p>
      <p className="text-ink-500">{hint}</p>
    </div>
  );
}
