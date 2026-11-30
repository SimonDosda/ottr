import { PostgreSQL } from "@codemirror/lang-sql";
import type { FilterOperator } from "../../bindings";

/**
 * Edits a query the way the grid's tools would: moving, removing and adding columns, sorting and
 * filtering. Edits are spliced into the text so its formatting and comments stay. Columns are the
 * query's result columns, identified by position, `names` being their names in order.
 *
 * A query the edit cannot be written into without changing what it means (a filter on a grouped
 * query, anything on a UNION) is first wrapped as `SELECT * FROM (…) AS q`.
 */

export type ColumnFilter = { operator: FilterOperator; value: string };

export const RESERVED = new Set(
  `all analyse analyze and any array as asc asymmetric authorization binary both case cast check
  collate collation column concurrently constraint create cross current_catalog current_date
  current_role current_schema current_time current_timestamp current_user default deferrable desc
  distinct do else end except false fetch for foreign freeze from full grant group having ilike in
  initially inner intersect into is isnull join lateral leading left like limit localtime
  localtimestamp natural not notnull null offset on only or order outer overlaps placing primary
  references returning right select session_user similar some symmetric system_user table
  tablesample then to trailing true union unique user using variadic verbose when where window
  with`.split(/\s+/),
);

export const quoteIdent = (name: string) =>
  /^[a-z_][a-z\d_$]*$/.test(name) && !RESERVED.has(name) ? name : `"${name.replace(/"/g, '""')}"`;

const quoteLiteral = (value: string) => `'${value.replace(/'/g, "''")}'`;

export type Token = { name: string; from: number; to: number; word: string | null };

type Item = {
  from: number;
  to: number;
  /** The expression, without its alias. */
  expr: string;
  alias: string | null;
  /** For `*` and `t.*`: what comes before the `*`, such as `t.`. */
  star: string | null;
  /** The expression as the left side of a comparison, and before a `::` cast. */
  operand: string;
  castOperand: string;
};

export type Span = { from: number; to: number };

export type Query = {
  text: string;
  items: Item[];
  /** The text between consecutive items. */
  separators: string[];
  list: Span;
  /** The FROM clause's tokens, after the FROM keyword. */
  fromTokens: Token[];
  /** From the WHERE keyword to the end of its condition. */
  whereClause: Span | null;
  where: Span | null;
  /** A top-level OR: the condition is kept whole, and parenthesized before adding to it. */
  whereHasOr: boolean;
  conjuncts: Span[];
  /** Where a WHERE clause goes when there is none. */
  whereAt: number;
  /** From the ORDER keyword to the end of its list. */
  orderClause: Span | null;
  orderItems: Span[];
  orderByAt: number;
  /** UNION, INTERSECT or EXCEPT. */
  compound: boolean;
  /** DISTINCT, GROUP BY, HAVING or a window function: a WHERE would change the result. */
  aggregated: boolean;
  /** GROUP BY or ORDER BY refers to columns by position. */
  ordinals: boolean;
  /** FROM reads more than one table, so a bare `*` cannot be spelled out without qualifiers. */
  multiSource: boolean;
};

export type Column = {
  item: number;
  expr: string;
  operand: string;
  castOperand: string;
  orderKey: string;
};

const CLAUSES = new Set(
  "from into where group having window order limit offset fetch for union intersect except".split(
    " ",
  ),
);
const SET_OPERATIONS = new Set(["union", "intersect", "except"]);
const AFTER_ORDER = new Set(["limit", "offset", "fetch", "for"]);
/** Keywords after which a trailing name is part of the expression rather than its alias. */
const BINDING = new Set(
  "and or not is in like ilike similar between then else when case distinct as collate at zone interval array exists any all some".split(
    " ",
  ),
);
const VALUES = new Set(["null", "true", "false", "end"]);

function tokenize(text: string): Token[] {
  const statement = PostgreSQL.language.parser.parse(text).topNode.getChild("Statement");
  const tokens: Token[] = [];
  for (let node = statement?.firstChild; node; node = node.nextSibling) {
    if (/Comment$/.test(node.name) || node.name === ";") continue;
    const word = node.name === "Keyword" ? text.slice(node.from, node.to).toLowerCase() : null;
    tokens.push({ name: node.name, from: node.from, to: node.to, word });
  }
  return tokens;
}

export function parse(text: string): Query | null {
  const tokens = tokenize(text);
  const start = tokens.findIndex((t) => t.word === "select");
  if (start < 0) return null;
  const end = tokens.length;
  const isComma = (t: Token) => t.name === "Punctuation" && text.slice(t.from, t.to) === ",";
  const query: Query = {
    text,
    items: [],
    separators: [],
    list: { from: 0, to: 0 },
    fromTokens: [],
    whereClause: null,
    where: null,
    whereHasOr: false,
    conjuncts: [],
    whereAt: tokens[end - 1].to,
    orderClause: null,
    orderItems: [],
    orderByAt: tokens[end - 1].to,
    compound: false,
    aggregated: false,
    ordinals: false,
    multiSource: false,
  };

  let i = start + 1;
  if (tokens[i]?.word === "distinct") {
    query.aggregated = true;
    i++;
    if (tokens[i]?.word === "on") i += 2;
  } else if (tokens[i]?.word === "all") i++;

  const listStart = i;
  for (; i < end; i++) {
    const t = tokens[i];
    if (t.word === "over") query.aggregated = true;
    if (t.word && CLAUSES.has(t.word) && !(t.word === "from" && tokens[i - 1]?.word === "distinct"))
      break;
  }
  query.items = groups(tokens.slice(listStart, i), isComma).map((group) => readItem(text, group));
  for (let k = 1; k < query.items.length; k++)
    query.separators.push(text.slice(query.items[k - 1].to, query.items[k].from));
  if (query.items.length > 0)
    query.list = { from: query.items[0].from, to: query.items[query.items.length - 1].to };

  const clauseEnd = (from: number, stop: (word: string) => boolean) => {
    let k = from;
    while (k < end && !(tokens[k].word && stop(tokens[k].word!))) k++;
    return k;
  };
  const afterFrom = (word: string) => CLAUSES.has(word) && word !== "from" && word !== "into";
  let whereAt: number | null = null;
  let orderByAt: number | null = null;

  while (i < end) {
    const word = tokens[i].word!;
    if (SET_OPERATIONS.has(word)) {
      query.compound = true;
      break;
    }
    if (word === "from" || word === "into") {
      const next = clauseEnd(i + 1, afterFrom);
      if (word === "from") query.fromTokens = tokens.slice(i + 1, next);
      for (let k = i + 1; k < next; k++)
        if (tokens[k].word === "join" || isComma(tokens[k])) query.multiSource = true;
      i = next;
    } else if (word === "where") {
      const next = clauseEnd(i + 1, (w) => afterFrom(w) && w !== "where");
      if (next > i + 1) {
        const condition = tokens.slice(i + 1, next);
        query.where = { from: condition[0].from, to: condition[condition.length - 1].to };
        query.whereClause = { from: tokens[i].from, to: query.where.to };
        query.whereHasOr = condition.some((t) => t.word === "or");
        query.conjuncts = query.whereHasOr ? [query.where] : splitConjuncts(condition);
      }
      i = next;
    } else if (word === "order") {
      whereAt ??= tokens[i - 1].to;
      const next = clauseEnd(i + 2, (w) => AFTER_ORDER.has(w) || SET_OPERATIONS.has(w));
      const listed = tokens.slice(i + 2, next);
      query.orderClause = { from: tokens[i].from, to: tokens[next - 1].to };
      query.orderItems = groups(listed, isComma).map(span);
      if (query.orderItems.some((s) => /^\d+$/.test(text.slice(s.from, s.to).split(/\s/)[0])))
        query.ordinals = true;
      i = next;
    } else {
      if (word === "group" || word === "having" || word === "window") query.aggregated = true;
      whereAt ??= tokens[i - 1].to;
      if (AFTER_ORDER.has(word)) orderByAt ??= tokens[i - 1].to;
      const next = clauseEnd(i + 1, (w) => CLAUSES.has(w) && w !== "from");
      if (word === "group")
        for (let k = i + 2; k < next; k++)
          if (tokens[k].name === "Number" && (k === i + 2 || isComma(tokens[k - 1])))
            query.ordinals = true;
      i = next;
    }
  }
  if (whereAt !== null) query.whereAt = whereAt;
  if (orderByAt !== null) query.orderByAt = orderByAt;
  return query;
}

function groups(tokens: Token[], isSeparator: (t: Token) => boolean): Token[][] {
  const result: Token[][] = [[]];
  for (const t of tokens) {
    if (isSeparator(t)) result.push([]);
    else result[result.length - 1].push(t);
  }
  return result.filter((group) => group.length > 0);
}

export const span = (group: Token[]): Span => ({
  from: group[0].from,
  to: group[group.length - 1].to,
});

/** Splits a condition on its top-level ANDs, leaving those of BETWEEN … AND … alone. */
export function splitConjuncts(tokens: Token[]): Span[] {
  let inBetween = false;
  const isAnd = (t: Token) => {
    if (t.word === "between") inBetween = true;
    if (t.word !== "and") return false;
    if (inBetween) {
      inBetween = false;
      return false;
    }
    return true;
  };
  return groups(tokens, isAnd).map(span);
}

function readItem(text: string, tokens: Token[]): Item {
  const from = tokens[0].from;
  const to = tokens[tokens.length - 1].to;
  const whole = text.slice(from, to);
  const star = /^((?:[^*]*\.)?)\*$/.exec(whole.replace(/\s+/g, ""));
  const operands = (exprTokens: Token[]) => {
    const expr = text.slice(from, exprTokens[exprTokens.length - 1].to);
    const call = exprTokens.length === 2 && exprTokens[1].name === "Parens";
    if (exprTokens.length === 1 || call) return { expr, operand: expr, castOperand: expr };
    const spaced = exprTokens.some((t, k) => k > 0 && t.from > exprTokens[k - 1].to);
    return { expr, operand: spaced ? `(${expr})` : expr, castOperand: `(${expr})` };
  };

  const as = tokens.findIndex((t) => t.word === "as");
  if (as > 0 && as < tokens.length - 1) {
    return {
      from,
      to,
      ...operands(tokens.slice(0, as)),
      alias: text.slice(tokens[as + 1].from, to),
      star: null,
    };
  }
  const last = tokens[tokens.length - 1];
  const prev = tokens[tokens.length - 2];
  const isName = (t: Token) =>
    t.name === "Identifier" ||
    t.name === "QuotedIdentifier" ||
    (t.name === "Keyword" && !VALUES.has(t.word!) && !BINDING.has(t.word!));
  const implicitAlias =
    prev &&
    isName(last) &&
    prev.name !== "Operator" &&
    prev.name !== "Punctuation" &&
    !(prev.word && BINDING.has(prev.word));
  if (implicitAlias) {
    return {
      from,
      to,
      ...operands(tokens.slice(0, -1)),
      alias: text.slice(last.from, last.to),
      star: null,
    };
  }
  return { from, to, ...operands(tokens), alias: null, star: star ? star[1] : null };
}

export function columnsOf(query: Query, names: string[]): Column[] | null {
  const stars = query.items.filter((item) => item.star !== null);
  if (stars.length > 1) return null;
  const starWidth = names.length - (query.items.length - stars.length);
  if (stars.length === 0 ? starWidth !== 0 : starWidth < 0) return null;
  if (stars.length === 1 && stars[0].star === "" && query.multiSource) return null;

  const columns: Column[] = [];
  query.items.forEach((item, index) => {
    if (item.star === null) {
      const { expr, operand, castOperand, alias } = item;
      columns.push({ item: index, expr, operand, castOperand, orderKey: alias ?? expr });
      return;
    }
    for (const name of names.slice(columns.length, columns.length + starWidth)) {
      const expr = item.star + quoteIdent(name);
      columns.push({ item: index, expr, operand: expr, castOperand: expr, orderKey: expr });
    }
  });
  return columns;
}

function wrap(text: string) {
  const body = text.trim().replace(/;\s*$/, "");
  return `SELECT *\nFROM (\n${body}\n) AS q`;
}

export const splice = (text: string, from: number, to: number, insert: string) =>
  text.slice(0, from) + insert + text.slice(to);

type Purpose = "columns" | "filter" | "sort" | "join";

/** The query, wrapped first when the edit cannot go into it as written. */
export function prepare(text: string, names: string[], purpose: Purpose) {
  let query = parse(text);
  const wrapFirst =
    !query ||
    query.compound ||
    ((purpose === "filter" || purpose === "join") && query.aggregated) ||
    (purpose === "columns" && query.ordinals);
  if (wrapFirst) query = parse(wrap(text));
  let columns = query && columnsOf(query, names);
  if (query && !columns) {
    query = parse(wrap(query.text));
    columns = query && columnsOf(query, names);
  }
  if (!query || !columns)
    throw new Error("The query's columns could not be matched to its SELECT list.");
  return { query, columns };
}

/** The query with its `*` spelled out, so each column has an item of its own. */
export function explicitColumns(text: string, names: string[], purpose: Purpose = "columns") {
  const { query, columns } = prepare(text, names, purpose);
  const star = query.items.findIndex((item) => item.star !== null);
  if (star < 0) return { query, columns };
  const separator = query.separators[0] ?? ", ";
  const spelled = columns.filter((c) => c.item === star).map((c) => c.expr);
  const item = query.items[star];
  const next = parse(splice(query.text, item.from, item.to, spelled.join(separator)))!;
  return { query: next, columns: columnsOf(next, names)! };
}

/** The SELECT list with these items, reusing the separators between the current ones. */
export function listText(query: Query, texts: string[]) {
  const separator = query.separators[0] ?? ", ";
  return texts.map((t, i) => (i === 0 ? t : (query.separators[i - 1] ?? separator) + t)).join("");
}

function rebuildList(query: Query, texts: string[]) {
  return splice(query.text, query.list.from, query.list.to, listText(query, texts));
}

/** Moves column `from` so it ends up at position `to`. */
export function moveColumn(text: string, names: string[], from: number, to: number): string {
  const { query } = explicitColumns(text, names);
  const texts = query.items.map((item) => query.text.slice(item.from, item.to));
  const [moved] = texts.splice(from, 1);
  texts.splice(to, 0, moved);
  return rebuildList(query, texts);
}

/** How the column is written in the SELECT list, to add it back after removing it. */
export function columnText(text: string, names: string[], index: number): string {
  const { query } = explicitColumns(text, names);
  const item = query.items[index];
  return query.text.slice(item.from, item.to);
}

export function removeColumn(text: string, names: string[], index: number): string {
  const { query } = explicitColumns(text, names);
  if (query.items.length <= 1) return query.text;
  const texts = query.items.map((item) => query.text.slice(item.from, item.to));
  texts.splice(index, 1);
  return rebuildList(query, texts);
}

export function addColumn(text: string, names: string[], expr: string): string {
  const { query } = prepare(text, names, "columns");
  const separator = query.separators[0] ?? ", ";
  return splice(query.text, query.list.to, query.list.to, separator + expr);
}

export const normalize = (sql: string) => sql.replace(/\s+/g, " ").trim().toLowerCase();

function orderItemKey(text: string) {
  const match = /^(.*?)(?:\s+(asc|desc))?(?:\s+nulls\s+(?:first|last))?$/is.exec(text.trim())!;
  return { key: normalize(match[1]), descending: match[2]?.toLowerCase() === "desc" };
}

const matchesColumn = (key: string, column: Column) =>
  key === normalize(column.orderKey) || key === normalize(column.expr);

export function readSort(text: string, names: string[]) {
  const query = parse(text);
  const columns = query && columnsOf(query, names);
  if (!query || !columns || query.compound || query.orderItems.length === 0) return null;
  const first = query.orderItems[0];
  const { key, descending } = orderItemKey(text.slice(first.from, first.to));
  const index = columns.findIndex((column) => matchesColumn(key, column));
  return index < 0 ? null : { index, descending };
}

/** Sorts on the column first, keeping the query's other sort keys after it. */
export function setSort(
  text: string,
  names: string[],
  index: number,
  descending: boolean | null,
): string {
  const { query, columns } = prepare(text, names, "sort");
  const column = columns[index];
  const others = query.orderItems
    .map((s) => query.text.slice(s.from, s.to))
    .filter((item) => !matchesColumn(orderItemKey(item).key, column));
  const items = [
    ...(descending === null ? [] : [`${column.orderKey}${descending ? " DESC" : ""}`]),
    ...others,
  ];
  if (query.orderClause) {
    const clause = query.orderClause;
    if (items.length > 0) {
      const listFrom = query.orderItems[0]?.from ?? clause.to;
      return splice(query.text, listFrom, clause.to, items.join(", "));
    }
    const before = query.text.slice(0, clause.from).trimEnd();
    return before + query.text.slice(clause.to);
  }
  if (items.length === 0) return query.text;
  return splice(query.text, query.orderByAt, query.orderByAt, `\nORDER BY ${items.join(", ")}`);
}

function condition(column: Column, filter: ColumnFilter) {
  const expr = column.operand;
  const value = quoteLiteral(filter.value);
  switch (filter.operator) {
    case "equals":
      return `${expr} = ${value}`;
    case "notEquals":
      return `${expr} IS DISTINCT FROM ${value}`;
    case "lessThan":
      return `${expr} < ${value}`;
    case "lessOrEqual":
      return `${expr} <= ${value}`;
    case "greaterThan":
      return `${expr} > ${value}`;
    case "greaterOrEqual":
      return `${expr} >= ${value}`;
    case "contains":
      return `${column.castOperand}::text ILIKE ${quoteLiteral(`%${filter.value.replace(/[\\%_]/g, "\\$&")}%`)}`;
    case "isNull":
      return `${expr} IS NULL`;
    case "isNotNull":
      return `${expr} IS NOT NULL`;
  }
}

const normalizeSpaces = (sql: string) => sql.replace(/\s+/g, " ").trim();

const LITERAL = "'((?:[^']|'')*)'";
const COMPARISONS: [FilterOperator, string][] = [
  ["equals", "="],
  ["notEquals", "is distinct from"],
  ["lessOrEqual", "<="],
  ["greaterOrEqual", ">="],
  ["lessThan", "<"],
  ["greaterThan", ">"],
];

/** The filter a condition written by `condition` stands for. */
function readCondition(text: string, column: Column): ColumnFilter | null {
  const sql = normalizeSpaces(text);
  const after = (operand: string) => {
    const prefix = normalizeSpaces(operand);
    return sql.slice(0, prefix.length).toLowerCase() === prefix.toLowerCase()
      ? sql.slice(prefix.length)
      : null;
  };
  const unquote = (s: string) => s.replace(/''/g, "'");
  const cast = after(column.castOperand);
  const contains = cast !== null && /^::text ilike '%((?:[^']|'')*)%'$/i.exec(cast);
  if (contains)
    return { operator: "contains", value: unquote(contains[1]).replace(/\\(.)/g, "$1") };
  const rest = after(column.operand);
  if (rest === null) return null;
  if (/^ is null$/i.test(rest)) return { operator: "isNull", value: "" };
  if (/^ is not null$/i.test(rest)) return { operator: "isNotNull", value: "" };
  for (const [operator, symbol] of COMPARISONS) {
    const match = new RegExp(`^ ${symbol} ${LITERAL}$`, "i").exec(rest);
    if (match) return { operator, value: unquote(match[1]) };
  }
  return null;
}

export function readFilters(text: string, names: string[]) {
  const query = parse(text);
  const columns = query && columnsOf(query, names);
  if (!query || !columns || query.compound || query.aggregated) return [];
  return query.conjuncts.flatMap((conjunct) => {
    const conjunctText = text.slice(conjunct.from, conjunct.to);
    for (const [index, column] of columns.entries()) {
      const filter = readCondition(conjunctText, column);
      if (filter) return [{ index, filter }];
    }
    return [];
  });
}

/** Sets or clears the column's condition in the WHERE clause, leaving other conditions alone. */
export function setFilter(
  text: string,
  names: string[],
  index: number,
  filter: ColumnFilter | null,
): string {
  const { query, columns } = prepare(text, names, "filter");
  const column = columns[index];
  const written = filter && condition(column, filter);
  const conjuncts = query.conjuncts;
  const existing = conjuncts.findIndex(
    (c) => readCondition(query.text.slice(c.from, c.to), column) !== null,
  );

  if (existing >= 0) {
    const target = conjuncts[existing];
    if (written) return splice(query.text, target.from, target.to, written);
    if (conjuncts.length === 1) {
      const clauseStart = query.text.slice(0, target.from).search(/\s*where\s*$/i);
      return query.text.slice(0, clauseStart) + query.text.slice(query.where!.to);
    }
    return existing < conjuncts.length - 1
      ? splice(query.text, target.from, conjuncts[existing + 1].from, "")
      : splice(query.text, conjuncts[existing - 1].to, target.to, "");
  }
  if (!written) return query.text;
  if (query.where) {
    const where = query.text.slice(query.where.from, query.where.to);
    return splice(
      query.text,
      query.where.from,
      query.where.to,
      `${query.whereHasOr ? `(${where})` : where} AND ${written}`,
    );
  }
  return splice(query.text, query.whereAt, query.whereAt, `\nWHERE ${written}`);
}
