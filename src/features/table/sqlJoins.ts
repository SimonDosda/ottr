import { PostgreSQL } from "@codemirror/lang-sql";
import {
  columnsOf,
  explicitColumns,
  listText,
  normalize,
  parse,
  quoteIdent,
  span,
  splitConjuncts,
  type Column,
  type Query,
  type Span,
  type Token,
} from "./sqlEdits";

/**
 * Expands a foreign key of the query's result into the query itself: a LEFT JOIN to the table it
 * references, whose columns are added right after the key's. Collapsing it removes the join and
 * everything that goes through it.
 */

export type JoinKey = {
  name: string;
  /** Names of the key's columns in the result. */
  columns: string[];
  referencedSchema: string;
  referencedTable: string;
  /** Paired with `columns` by position. */
  referencedColumns: string[];
};

/** A table's column names, when they are known. */
export type TableColumns = (schema: string, table: string) => string[] | undefined;

type Source = {
  /** From the join keywords to the end of the ON condition. */
  from: number;
  to: number;
  /** Schema and name, missing for a subquery or a function. */
  table: [string, string] | null;
  /** What its columns are qualified with: its alias, or its table's name. */
  qualifier: string;
  leftJoin: boolean;
  on: Span | null;
  conjuncts: Span[];
};

type Edit = { from: number; to: number; insert: string };

const DEFAULT_SCHEMA = "public";
const JOIN_WORDS = new Set(["left", "right", "inner", "full", "outer", "cross", "natural", "join"]);
const NOT_ALIASES = new Set([...JOIN_WORDS, "on", "using", "tablesample", "lateral"]);

function applyEdits(text: string, edits: Edit[]) {
  return [...edits]
    .sort((a, b) => b.from - a.from)
    .reduce((result, e) => result.slice(0, e.from) + e.insert + result.slice(e.to), text);
}

/** `a.b`, `"A"."b"` → names as Postgres reads them. */
function namePath(text: string): string[] {
  return [...text.matchAll(/"((?:[^"]|"")*)"|([^."\s]+)/g)].map((m) =>
    m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2].toLowerCase(),
  );
}

const isComma = (text: string, t: Token) =>
  t.name === "Punctuation" && text.slice(t.from, t.to) === ",";

function readSources(query: Query): Source[] {
  const { text, fromTokens: tokens } = query;
  const sources: Source[] = [];
  let k = 0;
  while (k < tokens.length) {
    const start = tokens[k];
    let leftJoin = false;
    for (; k < tokens.length && tokens[k].word && JOIN_WORDS.has(tokens[k].word!); k++)
      if (tokens[k].word === "left") leftJoin = true;
    const ref = tokens[k++];
    if (!ref) break;
    let table: [string, string] | null = null;
    if (ref.name !== "Parens" && tokens[k]?.name !== "Parens") {
      const path = namePath(text.slice(ref.from, ref.to));
      if (path.length === 1) table = [DEFAULT_SCHEMA, path[0]];
      else if (path.length === 2) table = [path[0], path[1]];
    } else if (ref.name !== "Parens") k++;

    let alias: Token | null = null;
    if (tokens[k]?.word === "as") {
      alias = tokens[k + 1] ?? null;
      k += 2;
    } else if (
      tokens[k] &&
      /Identifier$|^Keyword$/.test(tokens[k].name) &&
      !NOT_ALIASES.has(tokens[k].word ?? "")
    ) {
      alias = tokens[k++];
    }
    if (tokens[k]?.name === "Parens") k++;

    let on: Span | null = null;
    let conjuncts: Span[] = [];
    if (tokens[k]?.word === "on") {
      const conditionStart = ++k;
      while (
        k < tokens.length &&
        !(tokens[k].word && JOIN_WORDS.has(tokens[k].word!)) &&
        !isComma(text, tokens[k])
      )
        k++;
      const condition = tokens.slice(conditionStart, k);
      if (condition.length > 0) {
        on = span(condition);
        conjuncts = splitConjuncts(condition);
      }
    } else if (tokens[k]?.word === "using") {
      k += 2;
    }
    sources.push({
      from: start.from,
      to: tokens[k - 1].to,
      table,
      qualifier: alias ? text.slice(alias.from, alias.to) : table ? quoteIdent(table[1]) : "",
      leftJoin,
      on,
      conjuncts,
    });
    if (tokens[k] && isComma(text, tokens[k])) k++;
  }
  return sources;
}

/**
 * Prefixes bare references to `targets` with the qualifier of the source they come from, so they
 * stay unambiguous once another table with such columns is joined. Names in ORDER BY that are
 * output columns are left alone, Postgres reading them as the output column.
 */
function qualify(
  query: Query,
  sources: Source[],
  targets: Set<string>,
  tableColumns: TableColumns,
  outputNames: Set<string>,
): string {
  const { text } = query;
  if (targets.size === 0 || query.fromTokens.length === 0) return text;
  const columnsOfSource = (source: Source) => source.table && tableColumns(...source.table);
  const ownerOf = (name: string) => {
    const owner = sources.find((s) => columnsOfSource(s)?.includes(name));
    if (owner) return owner;
    const unknown = sources.filter((s) => !columnsOfSource(s));
    return unknown.length === 1 ? unknown[0] : null;
  };
  const fromStart = query.fromTokens[0].from;
  const fromEnd = query.fromTokens[query.fromTokens.length - 1].to;
  const inSourceNames = (pos: number) =>
    pos >= fromStart &&
    pos < fromEnd &&
    !sources.some((s) => s.on && s.on.from <= pos && pos < s.on.to);
  const aliases = query.items.flatMap((item) =>
    item.alias ? [{ from: item.to - item.alias.length, to: item.to }] : [],
  );
  const orderStart = query.orderClause?.from ?? Infinity;

  const tree = PostgreSQL.language.parser.parse(text);
  const statement = tree.topNode.getChild("Statement");
  if (!statement) return text;
  const edits: Edit[] = [];
  tree.iterate({
    from: statement.from,
    to: statement.to,
    enter: (node) => {
      const raw = text.slice(node.from, node.to);
      if (node.name === "Parens" && /^\(\s*(select|with)\b/i.test(raw)) return false;
      if (node.name === "CompositeIdentifier") return false;
      if (!/^(Identifier|QuotedIdentifier|Keyword|Type)$/.test(node.name)) return;
      const name = node.name === "QuotedIdentifier" ? namePath(raw)[0] : raw.toLowerCase();
      if (!targets.has(name)) return;
      if (inSourceNames(node.from) || aliases.some((a) => a.from <= node.from && node.from < a.to))
        return;
      if (node.from >= orderStart && outputNames.has(name)) return;
      const next = node.node.nextSibling;
      if (next && (next.name === "Parens" || next.name === "String") && next.from <= node.to + 1)
        return;
      const prev = node.node.prevSibling;
      const before = prev ? text.slice(prev.from, prev.to).toLowerCase() : "";
      if (before === "as" || before === ":" || before === ".") return;
      const owner = ownerOf(name);
      if (owner?.qualifier)
        edits.push({ from: node.from, to: node.from, insert: `${owner.qualifier}.` });
    },
  });
  return applyEdits(text, edits);
}

function uniqueAlias(key: JoinKey, sources: Source[]) {
  const taken = new Set(
    sources.flatMap((s) => [
      s.qualifier.toLowerCase(),
      ...(s.table ? [s.table[1].toLowerCase()] : []),
    ]),
  );
  const sanitize = (name: string) =>
    name
      .toLowerCase()
      .replace(/[^a-z\d_]+/g, "_")
      .replace(/^(?=\d)/, "t_");
  const usable = (name: string) => name !== "" && quoteIdent(name) === name;
  let base = sanitize(key.columns.length === 1 ? key.columns[0].replace(/_id$/i, "") : "");
  if (!usable(base)) base = sanitize(key.referencedTable);
  if (!usable(base)) base = `${base}_t`;
  let alias = base;
  for (let n = 2; taken.has(alias); n++) alias = `${base}_${n}`;
  return alias;
}

const IDENTIFIER_PATH =
  /^(?:"(?:[^"]|"")+"|[a-z_][\w$]*)(?:\s*\.\s*(?:"(?:[^"]|"")+"|[a-z_][\w$]*))*$/i;

/** An `a = b` condition, the same however its sides are ordered and its names quoted. */
function equality(text: string) {
  const sides = /^(.*?)\s*=\s*(.*)$/s.exec(text.trim());
  if (!sides) return normalize(text);
  const side = (s: string) => (IDENTIFIER_PATH.test(s) ? namePath(s).join("\u0000") : normalize(s));
  return [side(sides[1]), side(sides[2])].sort().join(" = ");
}

function findJoin(
  query: Query,
  sources: Source[],
  columns: Column[],
  names: string[],
  key: JoinKey,
) {
  const keyExprs = key.columns.map((c) => columns[names.indexOf(c)]?.expr);
  if (keyExprs.some((e) => e === undefined)) return null;
  return (
    sources.slice(1).find((s) => {
      if (!s.leftJoin || !s.table) return false;
      if (s.table[0] !== key.referencedSchema || s.table[1] !== key.referencedTable) return false;
      const expected = key.referencedColumns
        .map((ref, i) => equality(`${s.qualifier}.${quoteIdent(ref)} = ${keyExprs[i]}`))
        .sort();
      const actual = s.conjuncts.map((c) => equality(query.text.slice(c.from, c.to))).sort();
      return expected.length === actual.length && expected.every((e, i) => e === actual[i]);
    }) ?? null
  );
}

/** Names of the keys the query is joined through. */
export function joinedKeys(text: string, names: string[], keys: JoinKey[]): string[] {
  const query = parse(text);
  const columns = query && columnsOf(query, names);
  if (!query || !columns) return [];
  const sources = readSources(query);
  return keys.filter((key) => findJoin(query, sources, columns, names, key)).map((k) => k.name);
}

const isBare = (expr: string) => /^(?:[a-z_][\w$]*|"(?:[^"]|"")+")$/i.test(expr.trim());

export function addJoin(
  text: string,
  names: string[],
  key: JoinKey,
  tableColumns: TableColumns,
): string {
  const joined = tableColumns(key.referencedSchema, key.referencedTable);
  if (!joined) throw new Error(`The columns of ${key.referencedTable} are not loaded yet.`);
  const keyIndexes = key.columns.map((c) => names.indexOf(c));
  if (keyIndexes.some((i) => i < 0))
    throw new Error(`The columns of ${key.name} are not in the result.`);

  let { query, columns } = explicitColumns(text, names, "join");
  let sources = readSources(query);
  if (sources.length === 0) throw new Error("The query has no FROM clause to join to.");

  const targets = new Set([
    ...joined,
    ...keyIndexes
      .map((i) => columns[i].expr)
      .filter(isBare)
      .map((e) => namePath(e)[0]),
  ]);
  query = parse(qualify(query, sources, targets, tableColumns, new Set(names)))!;
  columns = columnsOf(query, names)!;
  sources = readSources(query);

  const alias = uniqueAlias(key, sources);
  const used = new Set(names);
  const items = joined.map((column) => {
    let name = used.has(column) ? `${alias}.${column}` : column;
    for (let n = 2; used.has(name); n++) name = `${alias}.${column}_${n}`;
    used.add(name);
    const expr = `${alias}.${quoteIdent(column)}`;
    return name === column ? expr : `${expr} AS ${quoteIdent(name)}`;
  });
  const on = key.referencedColumns
    .map((ref, i) => `${alias}.${quoteIdent(ref)} = ${columns[keyIndexes[i]].expr}`)
    .join(" AND ");
  const table = `${quoteIdent(key.referencedSchema)}.${quoteIdent(key.referencedTable)}`;

  const texts = query.items.map((item) => query.text.slice(item.from, item.to));
  const after = Math.max(...keyIndexes.map((i) => columns[i].item));
  texts.splice(after + 1, 0, ...items);
  const fromEnd = query.fromTokens[query.fromTokens.length - 1].to;
  return applyEdits(query.text, [
    { from: fromEnd, to: fromEnd, insert: `\nLEFT JOIN ${table} AS ${alias} ON ${on}` },
    { from: query.list.from, to: query.list.to, insert: listText(query, texts) },
  ]);
}

function refersTo(text: string, qualifier: string) {
  const escaped = qualifier.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^\\w$."])${escaped}\\s*\\.`, "i").test(text);
}

/** Removes the key's join, with the joins, columns, conditions and sort keys that go through it. */
export function removeJoin(text: string, names: string[], key: JoinKey): string {
  const query = parse(text);
  const columns = query && columnsOf(query, names);
  if (!query || !columns) return text;
  const sources = readSources(query);
  const join = findJoin(query, sources, columns, names, key);
  if (!join) return text;

  const slice = (s: Span) => query.text.slice(s.from, s.to);
  const removed = [join];
  for (let grew = true; grew;) {
    grew = false;
    for (const s of sources.slice(1))
      if (
        !removed.includes(s) &&
        s.on &&
        removed.some((r) => refersTo(slice(s.on!), r.qualifier))
      ) {
        removed.push(s);
        grew = true;
      }
  }
  const usesRemoved = (s: Span) => removed.some((r) => refersTo(slice(s), r.qualifier));
  const trimmedStart = (pos: number) => query.text.slice(0, pos).trimEnd().length;

  const kept = query.items.filter((item) => !usesRemoved(item));
  if (kept.length === 0) throw new Error("Every column of the query comes through this join.");
  const edits: Edit[] = [
    { from: query.list.from, to: query.list.to, insert: listText(query, kept.map(slice)) },
    ...removed.map((s) => ({ from: trimmedStart(s.from), to: s.to, insert: "" })),
  ];

  const keptConjuncts = query.conjuncts.filter((c) => !usesRemoved(c));
  if (query.where && keptConjuncts.length < query.conjuncts.length)
    edits.push(
      keptConjuncts.length > 0
        ? { ...query.where, insert: keptConjuncts.map(slice).join(" AND ") }
        : { from: trimmedStart(query.whereClause!.from), to: query.whereClause!.to, insert: "" },
    );

  const keptOrder = query.orderItems.filter((o) => !usesRemoved(o));
  if (query.orderClause && keptOrder.length < query.orderItems.length)
    edits.push(
      keptOrder.length > 0
        ? {
            from: query.orderItems[0].from,
            to: query.orderClause.to,
            insert: keptOrder.map(slice).join(", "),
          }
        : { from: trimmedStart(query.orderClause.from), to: query.orderClause.to, insert: "" },
    );
  return applyEdits(query.text, edits);
}

/** The table column a result column comes from, in a table with a primary key. */
export type ColumnOrigin = { schema: string; table: string; column: string; primaryKey: string[] };

/** Where an edit of a result column goes, and the result columns holding its row's key. */
export type EditTarget = ColumnOrigin & {
  /** The table's occurrence in the query, told apart by its qualifier when joined twice. */
  instance: string;
  key: { column: string; index: number }[];
};

/**
 * A result column can be edited when the full primary key of its table is in the result too,
 * from the same occurrence of the table. The SQL's qualifiers tell occurrences apart.
 */
export function editTargets(
  text: string,
  names: string[],
  origins: (ColumnOrigin | null)[],
): (EditTarget | null)[] {
  const query = parse(text);
  const columns = query && columnsOf(query, names);
  const sources = query ? readSources(query) : [];
  const qualifierOf = (source: Source) => namePath(source.qualifier).join(".");
  const sameTable = (a: ColumnOrigin, b: ColumnOrigin) =>
    a.schema === b.schema && a.table === b.table;

  const instanceOf = (i: number): string | null => {
    const origin = origins[i];
    if (!origin) return null;
    const path = columns ? namePath(columns[i].expr) : [];
    if (path.length >= 2) {
      const parts = path.slice(0, -1);
      const source = sources.find(
        (s) =>
          qualifierOf(s) === parts.join(".") ||
          (parts.length === 2 && s.table?.[0] === parts[0] && s.table[1] === parts[1]),
      );
      return source ? qualifierOf(source) : parts.join(".");
    }
    const ofTable = sources.filter(
      (s) => s.table?.[0] === origin.schema && s.table[1] === origin.table,
    );
    if (ofTable.length === 1) return qualifierOf(ofTable[0]);
    return sources.length <= 1 ? "" : null;
  };
  const instances = origins.map((_, i) => instanceOf(i));

  return origins.map((origin, i) => {
    const instance = instances[i];
    if (!origin || instance === null) return null;
    const key = origin.primaryKey.map((column) => {
      const found = origins.flatMap((other, j) =>
        other && sameTable(other, origin) && other.column === column && instances[j] === instance
          ? [j]
          : [],
      );
      return found.length === 1 ? { column, index: found[0] } : null;
    });
    if (key.some((k) => k === null)) return null;
    return { ...origin, instance, key: key as EditTarget["key"] };
  });
}
