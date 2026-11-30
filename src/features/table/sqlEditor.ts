import type { Completion, CompletionSource } from "@codemirror/autocomplete";
import { HighlightStyle, LanguageSupport, syntaxHighlighting } from "@codemirror/language";
import {
  keywordCompletionSource,
  PostgreSQL,
  schemaCompletionSource,
  type SQLConfig,
  type SQLNamespace,
} from "@codemirror/lang-sql";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { formatDialect, postgresql } from "sql-formatter";
import type { TableColumn } from "../../bindings";

export const formatSql = (text: string) =>
  formatDialect(text, { dialect: postgresql, keywordCase: "upper", tabWidth: 2 });

const quoteIdentifier = (name: string) =>
  /^[a-z_][a-z_\d$]*$/.test(name) ? undefined : `"${name.replace(/"/g, '""')}"`;

/** lang-sql reads a dot in a namespace key as a path separator. */
const escapeDots = (name: string) => name.replace(/\./g, "\\.");

export function sqlLanguage(columns: TableColumn[]) {
  const schema: Record<string, Record<string, Completion[]>> = {};
  for (const { schema: name, table, name: column, dataType } of columns) {
    ((schema[escapeDots(name)] ??= {})[escapeDots(table)] ??= []).push({
      label: column,
      apply: quoteIdentifier(column),
      type: "property",
      detail: dataType,
    });
  }
  const completions = completeSql({
    dialect: PostgreSQL,
    schema: schema as SQLNamespace,
    defaultSchema: "public",
  });
  return new LanguageSupport(
    PostgreSQL.language,
    PostgreSQL.language.data.of({ autocomplete: completions }),
  );
}

/**
 * Names match anywhere in them, keywords only from their start. Ranked: names starting with the
 * typed text, then keywords, then names with a word starting with it, then names containing it.
 * Keywords are left out after a qualifier (`alias.`, `schema.`).
 */
function completeSql(config: SQLConfig): CompletionSource {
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
    if (keywords?.from === from && !qualified) add(keywords.options, true);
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
