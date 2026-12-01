import type { ColumnInfo } from "../../bindings";

export const isJsonColumn = (column: ColumnInfo) =>
  column.dataType === "json" || column.dataType === "jsonb";

export type JsonTokenKind = "key" | "string" | "number" | "literal" | "punctuation";

export type JsonToken = { kind: JsonTokenKind; text: string };

/**
 * Splits JSON text into tokens, leaving out the whitespace between them. Values are kept exactly
 * as written: numbers aren't parsed, so formatting never rounds them, and repeated keys stay.
 * Returns null when the text isn't valid JSON.
 */
export function jsonTokens(text: string): JsonToken[] | null {
  try {
    JSON.parse(text);
  } catch {
    return null;
  }
  const tokens: JsonToken[] = [];
  let i = 0;
  while (i < text.length) {
    const char = text[i];
    if (/\s/.test(char)) {
      i++;
    } else if (char === '"') {
      let end = i + 1;
      while (text[end] !== '"') end += text[end] === "\\" ? 2 : 1;
      tokens.push({ kind: "string", text: text.slice(i, end + 1) });
      i = end + 1;
    } else if ("{}[]:,".includes(char)) {
      if (char === ":") tokens[tokens.length - 1].kind = "key";
      tokens.push({ kind: "punctuation", text: char });
      i++;
    } else {
      const match = /^[^\s{}[\]:,"]+/.exec(text.slice(i))![0];
      tokens.push({ kind: /^[-\d]/.test(match) ? "number" : "literal", text: match });
      i += match.length;
    }
  }
  return tokens;
}

/** The JSON without any whitespace between tokens, or the text unchanged when it isn't JSON. */
export function compactJson(text: string): string {
  return jsonTokens(text)?.map((t) => t.text).join("") ?? text;
}

/** The JSON indented by two spaces, with empty objects and arrays kept on one line. */
export function prettyJson(text: string): string {
  const tokens = jsonTokens(text);
  if (!tokens) return text;
  let out = "";
  let depth = 0;
  const newline = () => `\n${"  ".repeat(depth)}`;
  tokens.forEach(({ text: t }, i) => {
    const opens = t === "{" || t === "[";
    const closes = t === "}" || t === "]";
    const isEmpty = opens
      ? tokens[i + 1].text === (t === "{" ? "}" : "]")
      : closes && tokens[i - 1].text === (t === "}" ? "{" : "[");
    if (opens && !isEmpty) {
      depth++;
      out += t + newline();
    } else if (closes && !isEmpty) {
      depth--;
      out += newline() + t;
    } else if (t === ",") {
      out += "," + newline();
    } else if (t === ":") {
      out += ": ";
    } else {
      out += t;
    }
  });
  return out;
}
