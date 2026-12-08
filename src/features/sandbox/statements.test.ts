import { describe, expect, it } from "vitest";
import { inPlace, splitStatements, statementAt } from "./statements";

const texts = (sql: string) => splitStatements(sql).map((s) => sql.slice(s.from, s.to));

describe("splitStatements", () => {
  it("splits on semicolons and keeps a last statement without one", () => {
    expect(texts("SELECT 1;\n  SELECT 2 ;\nSELECT 3\n")).toEqual(["SELECT 1;", "SELECT 2 ;", "SELECT 3"]);
  });

  it("skips semicolons in strings, identifiers and comments", () => {
    const sql = `SELECT 'a;b', 'it''s;', "x;y" FROM t; -- no; split\nSELECT /* a; /* nested; */ b; */ 2;`;
    expect(texts(sql)).toEqual([
      `SELECT 'a;b', 'it''s;', "x;y" FROM t;`,
      "SELECT /* a; /* nested; */ b; */ 2;",
    ]);
  });

  it("skips semicolons in escaped strings", () => {
    expect(texts(String.raw`SELECT E'\';', 1; SELECT 2;`)).toEqual([
      String.raw`SELECT E'\';', 1;`,
      "SELECT 2;",
    ]);
  });

  it("skips semicolons in dollar-quoted bodies", () => {
    const fn = "CREATE FUNCTION f() RETURNS int AS $body$ BEGIN RETURN 1; END; $body$ LANGUAGE plpgsql;";
    expect(texts(`${fn}\nSELECT $$;$$;`)).toEqual([fn, "SELECT $$;$$;"]);
  });

  it("makes no statement of comments and empty ones", () => {
    expect(texts("-- just a comment\n;; /* and */ ")).toEqual([]);
    expect(texts("-- about it\nSELECT 1;")).toEqual(["SELECT 1;"]);
  });

  it("does not take positional parameters or names with $ for dollar quotes", () => {
    expect(texts("SELECT a$b, $1; SELECT 2;")).toEqual(["SELECT a$b, $1;", "SELECT 2;"]);
  });
});

describe("statementAt", () => {
  const sql = "SELECT 1;\n\nSELECT 2;  \nSELECT 3";
  const at = (cursor: number) => {
    const s = statementAt(sql, cursor);
    return s && sql.slice(s.from, s.to);
  };

  it("finds the statement around the cursor", () => {
    expect(at(0)).toBe("SELECT 1;");
    expect(at(sql.indexOf("2"))).toBe("SELECT 2;");
    expect(at(sql.length)).toBe("SELECT 3");
  });

  it("takes the statement the cursor follows on its line", () => {
    expect(at(sql.indexOf("2;") + 4)).toBe("SELECT 2;");
  });

  it("takes the next statement from a line between them", () => {
    expect(at(sql.indexOf("\n\n") + 1)).toBe("SELECT 2;");
  });

  it("finds nothing in an empty script", () => {
    expect(statementAt("  -- nothing\n", 3)).toBeNull();
  });
});

describe("inPlace", () => {
  it("keeps the statement on its line and column", () => {
    const sql = "SELECT 1;\n  SELECT 2;";
    const from = sql.indexOf("SELECT 2");
    expect(inPlace(sql, from, sql.length)).toBe("\n  SELECT 2;");
  });
});
