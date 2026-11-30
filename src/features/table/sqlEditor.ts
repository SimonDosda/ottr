import type { Completion } from "@codemirror/autocomplete";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { PostgreSQL, sql, type SQLNamespace } from "@codemirror/lang-sql";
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
  return sql({
    dialect: PostgreSQL,
    schema: schema as SQLNamespace,
    defaultSchema: "public",
    upperCaseKeywords: true,
  });
}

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
