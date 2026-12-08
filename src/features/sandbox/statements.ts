/** One statement of a script, as a range of its text, from its first character to its `;`. */
export type Statement = { from: number; to: number };

/**
 * Splits SQL on the semicolons that end statements, skipping those inside strings, quoted
 * identifiers, dollar-quoted bodies and comments. Text that is only whitespace and comments
 * makes no statement.
 */
export function splitStatements(sql: string): Statement[] {
  const statements: Statement[] = [];
  let start: number | null = null;
  let i = 0;
  const begin = () => {
    if (start === null) start = i;
  };
  while (i < sql.length) {
    const c = sql[i];
    const next = sql[i + 1];
    if (c === "-" && next === "-") {
      const end = sql.indexOf("\n", i);
      i = end === -1 ? sql.length : end + 1;
    } else if (c === "/" && next === "*") {
      let depth = 1;
      i += 2;
      while (i < sql.length && depth > 0) {
        if (sql[i] === "/" && sql[i + 1] === "*") (depth++, (i += 2));
        else if (sql[i] === "*" && sql[i + 1] === "/") (depth--, (i += 2));
        else i++;
      }
    } else if (c === "'" || c === '"') {
      begin();
      const escapes = c === "'" && /[eE]/.test(sql[i - 1] ?? "") && !/\w/.test(sql[i - 2] ?? "");
      i++;
      while (i < sql.length) {
        if (escapes && sql[i] === "\\") i += 2;
        else if (sql[i] === c && sql[i + 1] === c) i += 2;
        else if (sql[i] === c) break;
        else i++;
      }
      i++;
    } else if (c === "$" && !/\w/.test(sql[i - 1] ?? "")) {
      begin();
      const tag = /^\$(?:[A-Za-z_\u0080-￿][\w\u0080-￿]*)?\$/.exec(sql.slice(i));
      if (tag) {
        const end = sql.indexOf(tag[0], i + tag[0].length);
        i = end === -1 ? sql.length : end + tag[0].length;
      } else i++;
    } else if (c === ";") {
      if (start !== null) statements.push({ from: start, to: i + 1 });
      start = null;
      i++;
    } else {
      if (!/\s/.test(c)) begin();
      i++;
    }
  }
  if (start !== null) statements.push({ from: start, to: sql.trimEnd().length });
  return statements;
}

/**
 * The statement the cursor is in, or the one it follows on the same line, as after typing its
 * `;`. Between statements, the next one.
 */
export function statementAt(sql: string, cursor: number): Statement | null {
  const statements = splitStatements(sql);
  const inside = statements.find((s) => cursor >= s.from && cursor <= s.to);
  if (inside) return inside;
  const ended = statements.filter((s) => s.to <= cursor);
  const before = ended[ended.length - 1];
  if (before && !sql.slice(before.to, cursor).includes("\n")) return before;
  return statements.find((s) => s.from >= cursor) ?? before ?? null;
}

/**
 * `sql[from, to)` preceded by blank lines and spaces up to where it starts, so that Postgres'
 * error positions give the line and column it has in the whole script.
 */
export function inPlace(sql: string, from: number, to: number) {
  const before = sql.slice(0, from);
  const lines = before.split("\n");
  return "\n".repeat(lines.length - 1) + " ".repeat(lines[lines.length - 1].length) + sql.slice(from, to);
}
