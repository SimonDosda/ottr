import { describe, expect, test } from "vitest";
import {
  addColumn,
  moveColumn,
  readFilters,
  readSort,
  removeColumn,
  setFilter,
  setSort,
} from "./sqlEdits";

const datapoints = `SELECT
  value->>'value' AS value,
  entity_id,
  company
FROM "public"."customer_datapoint"`;
const names = ["value", "entity_id", "company"];

describe("columns", () => {
  test("moving a column moves its item and keeps the layout", () => {
    expect(moveColumn(datapoints, names, 0, 2)).toBe(`SELECT
  entity_id,
  company,
  value->>'value' AS value
FROM "public"."customer_datapoint"`);
  });

  test("removing the last column drops its separator", () => {
    expect(removeColumn(datapoints, names, 2)).toBe(`SELECT
  value->>'value' AS value,
  entity_id
FROM "public"."customer_datapoint"`);
  });

  test("a single column is never removed", () => {
    expect(removeColumn("SELECT a FROM t", ["a"], 0)).toBe("SELECT a FROM t");
  });

  test("adding a column appends it with the list's separator", () => {
    expect(addColumn(datapoints, names, "created_at")).toContain("company,\n  created_at\nFROM");
  });

  test("moving a column out of * spells out the star", () => {
    expect(
      moveColumn(
        "SELECT u.*, i.total FROM users u JOIN invoices i ON true",
        ["id", "email", "total"],
        2,
        0,
      ),
    ).toBe("SELECT i.total, u.id, u.email FROM users u JOIN invoices i ON true");
  });

  test("a bare * is spelled out with quoted names when needed", () => {
    expect(removeColumn("SELECT * FROM users", ["id", "createdAt", "order"], 0)).toBe(
      'SELECT "createdAt", "order" FROM users',
    );
  });

  test("a bare * over a join is wrapped before being spelled out", () => {
    expect(removeColumn("SELECT * FROM a JOIN b ON true", ["x", "y"], 1)).toBe(
      "SELECT x\nFROM (\nSELECT * FROM a JOIN b ON true\n) AS q",
    );
  });

  test("columns referred to by position are wrapped before moving", () => {
    expect(moveColumn("SELECT a, count(*) FROM t GROUP BY 1", ["a", "count"], 1, 0)).toBe(
      "SELECT count, a\nFROM (\nSELECT a, count(*) FROM t GROUP BY 1\n) AS q",
    );
  });

  test("implicit aliases and casts are told apart", () => {
    const sql = "SELECT x::text, count(*) n, CASE WHEN a THEN 1 END c FROM t";
    expect(setFilter(sql, ["x", "n", "c"], 0, { operator: "equals", value: "1" })).toBe(
      "SELECT x::text, count(*) n, CASE WHEN a THEN 1 END c FROM t\nWHERE x::text = '1'",
    );
  });
});

describe("filters", () => {
  test("typing a value writes the condition on the column's expression", () => {
    let sql = datapoints;
    for (const value of ["A", "AB"]) sql = setFilter(sql, names, 2, { operator: "equals", value });
    expect(sql).toBe(`${datapoints}\nWHERE company = 'AB'`);
    expect(readFilters(sql, names)).toEqual([
      { index: 2, filter: { operator: "equals", value: "AB" } },
    ]);
  });

  test("a filter on an aliased expression uses the expression", () => {
    const sql = setFilter(datapoints, names, 0, { operator: "contains", value: "50%_x" });
    expect(sql).toContain(`WHERE (value->>'value')::text ILIKE '%50\\%\\_x%'`);
    expect(readFilters(sql, names)).toEqual([
      { index: 0, filter: { operator: "contains", value: "50%_x" } },
    ]);
  });

  test("expressions with spaces are parenthesized", () => {
    const sql = setFilter("SELECT a + b AS s FROM t", ["s"], 0, {
      operator: "greaterThan",
      value: "3",
    });
    expect(sql).toBe("SELECT a + b AS s FROM t\nWHERE (a + b) > '3'");
    expect(readFilters(sql, ["s"])[0].filter.operator).toBe("greaterThan");
  });

  test("conditions are added, replaced and removed next to the user's own", () => {
    const base = "SELECT a, b FROM t WHERE a > 1 AND b BETWEEN 1 AND 5 ORDER BY a";
    const added = setFilter(base, ["a", "b"], 1, { operator: "isNull", value: "" });
    expect(added).toBe(
      "SELECT a, b FROM t WHERE a > 1 AND b BETWEEN 1 AND 5 AND b IS NULL ORDER BY a",
    );
    const replaced = setFilter(added, ["a", "b"], 1, { operator: "equals", value: "O'Neil" });
    expect(replaced).toContain("AND b = 'O''Neil' ORDER BY");
    expect(readFilters(replaced, ["a", "b"])).toEqual([
      { index: 1, filter: { operator: "equals", value: "O'Neil" } },
    ]);
    expect(setFilter(replaced, ["a", "b"], 1, null)).toBe(base);
  });

  test("removing the only condition removes the WHERE clause", () => {
    const sql = setFilter("SELECT a FROM t\nLIMIT 5", ["a"], 0, { operator: "equals", value: "x" });
    expect(sql).toBe("SELECT a FROM t\nWHERE a = 'x'\nLIMIT 5");
    expect(setFilter(sql, ["a"], 0, null)).toBe("SELECT a FROM t\nLIMIT 5");
  });

  test("a condition with OR is parenthesized before adding to it", () => {
    expect(
      setFilter("SELECT a FROM t WHERE a = 1 OR a = 2", ["a"], 0, {
        operator: "isNotNull",
        value: "",
      }),
    ).toBe("SELECT a FROM t WHERE (a = 1 OR a = 2) AND a IS NOT NULL");
  });

  test("grouped queries are wrapped so the filter applies to their result", () => {
    expect(
      setFilter("SELECT a, count(*) AS n FROM t GROUP BY a", ["a", "n"], 1, {
        operator: "greaterThan",
        value: "2",
      }),
    ).toBe("SELECT *\nFROM (\nSELECT a, count(*) AS n FROM t GROUP BY a\n) AS q\nWHERE n > '2'");
  });

  test("a trailing semicolon and comments survive", () => {
    expect(
      setFilter("SELECT a -- the key\nFROM t;", ["a"], 0, { operator: "equals", value: "1" }),
    ).toBe("SELECT a -- the key\nFROM t\nWHERE a = '1';");
  });
});

describe("sort", () => {
  test("sorting uses the alias and puts the column first", () => {
    const sql = setSort(`${datapoints}\nORDER BY company, entity_id`, names, 0, true);
    expect(sql).toBe(`${datapoints}\nORDER BY value DESC, company, entity_id`);
    expect(readSort(sql, names)).toEqual({ index: 0, descending: true });
  });

  test("sorting again replaces the column's own key", () => {
    const sql = setSort(`${datapoints}\nORDER BY company DESC, entity_id`, names, 2, false);
    expect(sql).toBe(`${datapoints}\nORDER BY company, entity_id`);
  });

  test("clearing the only key removes the clause", () => {
    expect(setSort(`${datapoints}\nORDER BY company DESC\nLIMIT 3`, names, 2, null)).toBe(
      `${datapoints}\nLIMIT 3`,
    );
  });

  test("a new ORDER BY goes before LIMIT", () => {
    expect(setSort("SELECT a FROM t WHERE a > 1 LIMIT 3", ["a"], 0, false)).toBe(
      "SELECT a FROM t WHERE a > 1\nORDER BY a LIMIT 3",
    );
  });

  test("a UNION is wrapped first", () => {
    expect(setSort("SELECT a FROM t UNION SELECT b FROM u", ["a"], 0, true)).toBe(
      "SELECT *\nFROM (\nSELECT a FROM t UNION SELECT b FROM u\n) AS q\nORDER BY a DESC",
    );
  });
});
