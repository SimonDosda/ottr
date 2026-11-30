import type { Completion, CompletionSource } from "@codemirror/autocomplete";
import {
  HighlightStyle,
  LanguageSupport,
  syntaxHighlighting,
  syntaxTree,
} from "@codemirror/language";
import {
  keywordCompletionSource,
  PostgreSQL,
  schemaCompletionSource,
  type SQLConfig,
  type SQLNamespace,
} from "@codemirror/lang-sql";
import type { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";
import { tags } from "@lezer/highlight";
import { formatDialect, postgresql } from "sql-formatter";
import type { TableColumn } from "../../bindings";

export const formatSql = (text: string) =>
  formatDialect(text, { dialect: postgresql, keywordCase: "upper", tabWidth: 2 });

const quoteIdentifier = (name: string) =>
  /^[a-z_][a-z_\d$]*$/.test(name) ? undefined : `"${name.replace(/"/g, '""')}"`;

/** lang-sql reads a dot in a namespace key as a path separator. */
const escapeDots = (name: string) => name.replace(/\./g, "\\.");

const DEFAULT_SCHEMA = "public";

const tableKey = (schema: string, table: string) => `${schema}\0${table}`;

export function sqlLanguage(columns: TableColumn[]) {
  const schema: Record<string, Record<string, Completion[]>> = {};
  const columnsByTable = new Map<string, Completion[]>();
  for (const { schema: name, table, name: column, dataType } of columns) {
    const completion = {
      label: column,
      apply: quoteIdentifier(column),
      type: "property",
      detail: dataType,
    };
    ((schema[escapeDots(name)] ??= {})[escapeDots(table)] ??= []).push(completion);
    const key = tableKey(name, table);
    if (!columnsByTable.has(key)) columnsByTable.set(key, []);
    columnsByTable.get(key)!.push(completion);
  }
  const completions = completeSql(
    { dialect: PostgreSQL, schema: schema as SQLNamespace, defaultSchema: DEFAULT_SCHEMA },
    columnsByTable,
  );
  return new LanguageSupport(
    PostgreSQL.language,
    PostgreSQL.language.data.of({ autocomplete: completions }),
  );
}

/**
 * Names match anywhere in them, keywords only from their start. Ranked: names starting with the
 * typed text, then keywords, then names with a word starting with it, then names containing it.
 * Keywords are left out after a qualifier (`alias.`, `schema.`), and the columns of the
 * statement's tables are offered without one.
 */
function completeSql(
  config: SQLConfig,
  columnsByTable: Map<string, Completion[]>,
): CompletionSource {
  const fromSchema = schemaCompletionSource(config);
  const fromKeywords = keywordCompletionSource(PostgreSQL, true);

  return async (context) => {
    const [names, keywords] = await Promise.all([fromSchema(context), fromKeywords(context)]);
    const from = names?.from ?? keywords?.from;
    if (from === undefined) return null;
    const qualified = context.state.sliceDoc(from - 1, from) === ".";
    const typed = context.state.sliceDoc(from, context.pos).replace(/^"/, "").toLowerCase();

    const ranked: { option: Completion; tier: number; at: number }[] = [];
    const add = (options: readonly Completion[], areKeywords: boolean) => {
      for (const option of options) {
        const label = option.label.replace(/^"/, "");
        const match = findMatch(label, typed);
        if (!match || (areKeywords && match.tier > 0)) continue;
        const quote = option.label.length - label.length;
        ranked.push({ option, tier: areKeywords ? 1 : match.tier, at: match.at + quote });
      }
    };
    if (names) add(names.options, false);
    if (!qualified) {
      add(statementColumns(statementTables(context.state, context.pos), columnsByTable), false);
      if (keywords?.from === from) add(keywords.options, true);
    }
    if (ranked.length === 0) return null;

    ranked.sort(
      (a, b) =>
        a.tier - b.tier ||
        a.option.label.length - b.option.label.length ||
        a.option.label.localeCompare(b.option.label),
    );
    const matchAt = new Map(ranked.map(({ option, at }) => [option, at]));
    return {
      from,
      options: ranked.map(({ option }) => option),
      filter: false,
      getMatch: (option) => {
        const at = matchAt.get(option)!;
        return typed ? [at, at + typed.length] : [];
      },
    };
  };
}

/**
 * Columns of the statement's tables, inserted with their table's alias or name when another
 * table of the statement has a column of the same name.
 */
function statementColumns(tables: TableReference[], columnsByTable: Map<string, Completion[]>) {
  const columns = tables.flatMap((table) =>
    (columnsByTable.get(table.key) ?? []).map((column) => ({ table, column })),
  );
  const shared = new Set<string>();
  const seen = new Set<string>();
  for (const { column } of columns) {
    if (seen.has(column.label)) shared.add(column.label);
    seen.add(column.label);
  }
  return columns.map(({ table, column }): Completion => {
    const qualifier = table.alias ?? quoteIdentifier(table.name) ?? table.name;
    return {
      ...column,
      apply: shared.has(column.label)
        ? `${qualifier}.${column.apply ?? column.label}`
        : column.apply,
      detail: `${column.detail} · ${table.name}${table.alias ? ` ${table.alias}` : ""}`,
    };
  });
}

function findMatch(label: string, typed: string) {
  const name = label.toLowerCase();
  const at = name.indexOf(typed);
  if (at < 0) return null;
  if (at === 0) return { tier: 0, at };
  for (let i = at; i >= 0; i = name.indexOf(typed, i + 1))
    if (startsWord(label, i)) return { tier: 2, at: i };
  return { tier: 3, at };
}

const startsWord = (label: string, i: number) =>
  !/[\p{L}\d]/u.test(label[i - 1]) || (/\p{Lu}/u.test(label[i]) && /\p{Ll}/u.test(label[i - 1]));

const color = (name: string) => `var(--color-${name})`;

const highlighting = syntaxHighlighting(
  HighlightStyle.define([
    { tag: tags.keyword, color: color("brand-400") },
    { tag: tags.string, color: color("success-300") },
    { tag: [tags.number, tags.bool, tags.null], color: color("key") },
    { tag: [tags.lineComment, tags.blockComment], color: color("ink-500"), fontStyle: "italic" },
    { tag: [tags.typeName, tags.standard(tags.name)], color: color("brand-300") },
    { tag: [tags.operator, tags.punctuation, tags.bracket], color: color("ink-400") },
  ]),
);

const theme = EditorView.theme({
  "&": {
    backgroundColor: color("ink-900"),
    color: color("ink-100"),
    fontSize: "var(--text-xs)",
    border: `1px solid ${color("ink-700")}`,
    borderRadius: "var(--radius-sm)",
  },
  "&.cm-focused": { outline: "none", borderColor: color("brand-500") },
  ".cm-scroller": { fontFamily: "var(--font-mono)", lineHeight: "1.5" },
  ".cm-content": { padding: "6px 0", caretColor: color("ink-50") },
  ".cm-line": { padding: "0 8px" },
  ".cm-cursor": { borderLeftColor: color("ink-50") },
  "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": {
    backgroundColor: color("brand-900"),
  },
  ".cm-matchingBracket": { backgroundColor: color("ink-700"), outline: "none" },
  ".cm-tooltip": {
    backgroundColor: color("ink-900"),
    border: `1px solid ${color("ink-700")}`,
    borderRadius: "var(--radius-sm)",
    overflow: "hidden",
  },
  ".cm-tooltip-autocomplete > ul": { fontFamily: "var(--font-mono)", maxHeight: "16em" },
  ".cm-tooltip-autocomplete > ul > li": { padding: "2px 8px", color: color("ink-200") },
  ".cm-tooltip-autocomplete > ul > li[aria-selected]": {
    backgroundColor: color("brand-900"),
    color: color("ink-50"),
  },
  ".cm-completionMatchedText": { textDecoration: "none", color: color("brand-400") },
  ".cm-completionDetail": { color: color("ink-500"), fontStyle: "normal", marginLeft: "1em" },
});

export const sqlEditorTheme = [theme, highlighting, EditorView.lineWrapping];

const STARTS_TABLES = new Set(["from", "join", "update", "into"]);
const WITHIN_TABLES = new Set(
  "as only lateral natural cross inner outer left right full".split(" "),
);

type TableReference = { key: string; name: string; alias: string | null };

/** The tables the statement under `pos` reads or writes, each once per alias. */
function statementTables(state: EditorState, pos: number): TableReference[] {
  let statement: SyntaxNode | null = syntaxTree(state).resolveInner(pos, -1);
  while (statement && statement.name !== "Statement") statement = statement.parent;
  statement ??= syntaxTree(state).topNode.childBefore(pos);
  if (statement?.name !== "Statement") return [];

  const tables: TableReference[] = [];
  let inTables = false;
  let awaitingAlias: TableReference | null = null;
  for (let node = statement.firstChild; node; node = node.nextSibling) {
    if (node.name === "Keyword") {
      const word = state.sliceDoc(node.from, node.to).toLowerCase();
      if (word === "as") continue;
      awaitingAlias = null;
      if (STARTS_TABLES.has(word)) inTables = true;
      else if (!WITHIN_TABLES.has(word)) inTables = false;
    } else if (inTables && awaitingAlias && /^(Quoted)?Identifier$/.test(node.name)) {
      awaitingAlias.alias = state.sliceDoc(node.from, node.to);
      awaitingAlias = null;
    } else if (inTables && /Identifier$/.test(node.name)) {
      const path = identifierPath(state, node);
      const [schema, name] = path.length === 1 ? [DEFAULT_SCHEMA, path[0]] : path;
      awaitingAlias = path.length <= 2 ? { key: tableKey(schema, name), name, alias: null } : null;
      if (awaitingAlias) tables.push(awaitingAlias);
    } else {
      awaitingAlias = null;
    }
  }
  return tables.filter(
    (table, i) => tables.findIndex((t) => t.key === table.key && t.alias === table.alias) === i,
  );
}

function identifierPath(state: EditorState, node: SyntaxNode): string[] {
  const parts: SyntaxNode[] = [];
  if (node.name !== "CompositeIdentifier") parts.push(node);
  else
    for (let part = node.firstChild; part; part = part.nextSibling)
      if (part.name !== ".") parts.push(part);
  return parts.map((part) => {
    const text = state.sliceDoc(part.from, part.to);
    return part.name === "QuotedIdentifier"
      ? text.slice(1, -1).replace(/""/g, '"')
      : text.toLowerCase();
  });
}
