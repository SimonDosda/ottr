import type { ColumnInfo } from "../../bindings";

export type Choice = { value: string; label: string };

const booleanChoices: Choice[] = [
  { value: "t", label: "true" },
  { value: "f", label: "false" },
];

/** The values a boolean or enum column can hold, or null for free-form columns. */
export function choicesFor(column: ColumnInfo): Choice[] | null {
  if (column.dataType === "boolean") return booleanChoices;
  return column.enumValues?.map((v) => ({ value: v, label: v })) ?? null;
}

export function displayValue(value: string, column: ColumnInfo): string {
  if (column.dataType !== "boolean") return value;
  return booleanChoices.find((c) => c.value === value)?.label ?? value;
}
