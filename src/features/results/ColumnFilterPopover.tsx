import { useEffect, useRef, useState } from "react";
import type { ColumnInfo, Filter, FilterOperator } from "../../bindings";
import { choicesFor } from "./columnTypes";

type Props = {
  column: ColumnInfo;
  initial: Filter | undefined;
  onApply: (filter: Filter | null) => void;
  onClose: () => void;
};

const operators: { value: FilterOperator; label: string }[] = [
  { value: "contains", label: "contains" },
  { value: "equals", label: "equals" },
  { value: "notEquals", label: "not equal to" },
  { value: "lessThan", label: "less than" },
  { value: "lessOrEqual", label: "less than or equal" },
  { value: "greaterThan", label: "greater than" },
  { value: "greaterOrEqual", label: "greater than or equal" },
  { value: "isNull", label: "is null" },
  { value: "isNotNull", label: "is not null" },
];

const choiceOperators = new Set<FilterOperator>(["equals", "notEquals", "isNull", "isNotNull"]);

const controlClass =
  "w-full rounded border border-zinc-700 bg-zinc-950 px-2 py-1 text-xs text-zinc-100 outline-none focus:border-sky-500";

export function ColumnFilterPopover({ column, initial, onApply, onClose }: Props) {
  const choices = choicesFor(column);
  const availableOperators = choices
    ? operators.filter((op) => choiceOperators.has(op.value))
    : operators;
  const [operator, setOperator] = useState<FilterOperator>(
    initial && availableOperators.some((op) => op.value === initial.operator)
      ? initial.operator
      : availableOperators[0].value,
  );
  const [value, setValue] = useState(initial?.value || (choices?.[0]?.value ?? ""));
  const ref = useRef<HTMLFormElement>(null);
  const needsValue = operator !== "isNull" && operator !== "isNotNull";

  useEffect(() => {
    const closeOnOutsideClick = (e: MouseEvent) => {
      if (!ref.current?.contains(e.target as Node)) onClose();
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    return () => document.removeEventListener("mousedown", closeOnOutsideClick);
  }, [onClose]);

  return (
    <form
      ref={ref}
      className="absolute top-full left-0 z-20 mt-1 flex w-64 flex-col gap-2 rounded border border-zinc-700 bg-zinc-900 p-2 text-left font-sans shadow-xl"
      onKeyDown={(e) => e.key === "Escape" && onClose()}
      onSubmit={(e) => {
        e.preventDefault();
        onApply(
          needsValue && value === ""
            ? null
            : { column: column.name, operator, value: needsValue ? value : "" },
        );
      }}
    >
      <select
        className={controlClass}
        value={operator}
        onChange={(e) => setOperator(e.target.value as FilterOperator)}
      >
        {availableOperators.map((op) => (
          <option key={op.value} value={op.value}>
            {op.label}
          </option>
        ))}
      </select>
      {needsValue && choices ? (
        <select
          className={`${controlClass} font-mono`}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          autoFocus
        >
          {choices.map((choice) => (
            <option key={choice.value} value={choice.value}>
              {choice.label}
            </option>
          ))}
        </select>
      ) : needsValue ? (
        <input
          className={`${controlClass} font-mono`}
          value={value}
          placeholder="value"
          onChange={(e) => setValue(e.target.value)}
          autoFocus
        />
      ) : null}
      <div className="flex justify-end gap-1.5">
        {initial && (
          <button
            type="button"
            onClick={() => onApply(null)}
            className="rounded px-2 py-0.5 text-xs text-zinc-400 hover:bg-zinc-800"
          >
            Clear
          </button>
        )}
        <button
          type="submit"
          className="rounded bg-sky-600 px-2 py-0.5 text-xs font-medium text-white hover:bg-sky-500"
        >
          Apply
        </button>
      </div>
    </form>
  );
}
