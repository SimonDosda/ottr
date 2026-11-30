import { useEffect, useRef, useState } from "react";
import type { ColumnInfo, Filter, FilterOperator } from "../../bindings";
import { choicesFor } from "./columnTypes";

type Props = {
  column: ColumnInfo;
  initial: Filter | undefined;
  /** Called as the filter is edited, before it is applied. */
  onChange: (filter: Filter | null) => void;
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
  "w-full rounded border border-ink-700 bg-ink-950 px-2 py-1 text-xs text-ink-100 outline-none focus:border-brand-500";

export function ColumnFilterPopover({ column, initial, onChange, onApply, onClose }: Props) {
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
  const filter = (): Filter | null =>
    needsValue && value === ""
      ? null
      : { column: column.name, operator, value: needsValue ? value : "" };

  const edited = useRef({ operator, value });
  useEffect(() => {
    if (edited.current.operator === operator && edited.current.value === value) return;
    edited.current = { operator, value };
    onChange(filter());
  });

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
      className="absolute top-full left-0 z-20 mt-1 flex w-64 flex-col gap-2 rounded border border-ink-700 bg-ink-900 p-2 text-left font-sans shadow-xl"
      onKeyDown={(e) => e.key === "Escape" && onClose()}
      onSubmit={(e) => {
        e.preventDefault();
        onApply(filter());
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
            className="rounded px-2 py-0.5 text-xs text-ink-400 hover:bg-ink-800"
          >
            Clear
          </button>
        )}
        <button
          type="submit"
          className="rounded bg-brand-600 px-2 py-0.5 text-xs font-medium text-white hover:bg-brand-500"
        >
          Apply
        </button>
      </div>
    </form>
  );
}
