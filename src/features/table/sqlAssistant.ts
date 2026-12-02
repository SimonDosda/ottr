import type { TableColumn } from "../../bindings";
import type { SelectedTable } from "../../stores/explorer";

/** Streams a language model's answer to `prompt`, passing each part of it to `onText` as it comes. */
export type AskModel = (prompt: string, onText: (text: string) => void, signal: AbortSignal) => Promise<void>;

/** About 10k tokens. Past this, only the tables the request or query names get their columns. */
const SCHEMA_BUDGET = 40_000;

function describeTables(columns: TableColumn[]) {
  const tables = new Map<string, string[]>();
  for (const column of columns) {
    const name = `${column.schema}.${column.table}`;
    const described = `${column.name} ${column.dataType}${column.isPrimaryKey ? " primary key" : ""}`;
    tables.set(name, [...(tables.get(name) ?? []), described]);
  }
  return [...tables].map(([name, described]) => ({ name, line: `${name}(${described.join(", ")})` }));
}

function schemaText(columns: TableColumn[], table: SelectedTable, mentions: string) {
  const tables = describeTables(columns);
  const full = tables.map((t) => t.line).join("\n");
  if (full.length <= SCHEMA_BUDGET) return full;

  const text = mentions.toLowerCase();
  const current = `${table.schema}.${table.name}`;
  const named = (name: string) => name === current || text.includes(name.split(".")[1].toLowerCase());
  const described = tables.filter((t) => named(t.name)).map((t) => t.line);
  const others = tables.filter((t) => !named(t.name)).map((t) => t.name);
  return [...described, `Other tables, columns not shown: ${others.join(", ")}`].join("\n");
}

export function sqlPrompt(request: string, sql: string, columns: TableColumn[], table: SelectedTable) {
  return `You write PostgreSQL queries for OTTR, a database client that shows a query's result in a grid.
Answer with a single SELECT query and nothing else: no explanation, no Markdown.

The database's tables:
${schemaText(columns, table, `${request}\n${sql}`)}

The user is looking at ${table.schema}.${table.name} with this query, which you can start from:
${sql}

The user's request: ${request}`;
}

/** The query in an answer, without the Markdown code fence a model may put around it anyway. */
export function sqlFromAnswer(answer: string) {
  return answer
    .replace(/^\s*```\w*\n?/, "")
    .replace(/\n?```\s*$/, "")
    .trim();
}
