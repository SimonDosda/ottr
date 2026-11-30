import { describe, expect, test } from "vitest";
import { addJoin, editTargets, joinedKeys, removeJoin, type JoinKey } from "./sqlJoins";
import { setFilter, setSort } from "./sqlEdits";

const tables: Record<string, string[]> = {
  customer_datapoint: ["id", "entity_id", "company", "value"],
  entity: ["id", "name", "company_id"],
  company: ["id", "name"],
  users: ["id", "name", "manager_id"],
};
const tableColumns = (schema: string, table: string) =>
  schema === "public" ? tables[table] : undefined;

const key = (column: string, table: string, name = `${column}_fkey`): JoinKey => ({
  name,
  columns: [column],
  referencedSchema: "public",
  referencedTable: table,
  referencedColumns: ["id"],
});

const datapoints = `SELECT
  value->>'value' AS value,
  entity_id,
  company
FROM "public"."customer_datapoint"
WHERE company = 'AB'
ORDER BY value DESC`;
const names = ["value", "entity_id", "company"];

describe("adding a join", () => {
  test("adds the table's columns after the key and qualifies the key", () => {
    expect(addJoin(datapoints, names, key("entity_id", "entity"), tableColumns)).toBe(`SELECT
  value->>'value' AS value,
  customer_datapoint.entity_id,
  entity.id,
  entity.name,
  entity.company_id,
  company
FROM "public"."customer_datapoint"
LEFT JOIN public.entity AS entity ON entity.id = customer_datapoint.entity_id
WHERE company = 'AB'
ORDER BY value DESC`);
  });

  test("qualifies bare names the joined table also has, but not output names in ORDER BY", () => {
    const sql = "SELECT id, company_id, name FROM entity WHERE name = 'x' ORDER BY name";
    expect(addJoin(sql, ["id", "company_id", "name"], key("company_id", "company"), tableColumns))
      .toBe(`SELECT entity.id, entity.company_id, company.id AS "company.id", company.name AS "company.name", entity.name FROM entity
LEFT JOIN public.company AS company ON company.id = entity.company_id WHERE entity.name = 'x' ORDER BY name`);
  });

  test("a table joined to itself gets an alias of its own", () => {
    expect(
      addJoin(
        "SELECT id, name, manager_id FROM users",
        ["id", "name", "manager_id"],
        key("manager_id", "users"),
        tableColumns,
      ),
    ).toBe(
      `SELECT users.id, users.name, users.manager_id, manager.id AS "manager.id", manager.name AS "manager.name", manager.manager_id AS "manager.manager_id" FROM users
LEFT JOIN public.users AS manager ON manager.id = users.manager_id`,
    );
  });

  test("a grouped query is wrapped before joining", () => {
    const sql = "SELECT entity_id, count(*) AS n FROM customer_datapoint GROUP BY entity_id";
    expect(addJoin(sql, ["entity_id", "n"], key("entity_id", "entity"), tableColumns)).toBe(
      `SELECT q.entity_id, entity.id, entity.name, entity.company_id, n
FROM (
${sql}
) AS q
LEFT JOIN public.entity AS entity ON entity.id = q.entity_id`,
    );
  });

  test("unknown table columns are refused", () => {
    expect(() => addJoin("SELECT a FROM t", ["a"], key("a", "nowhere"), tableColumns)).toThrow(
      /not loaded/,
    );
  });
});

describe("reading and removing joins", () => {
  const entityKey = key("entity_id", "entity");
  const companyKey = key("company_id", "company");
  const once = addJoin(datapoints, names, entityKey, tableColumns);
  const onceNames = ["value", "entity_id", "id", "name", "company_id", "company"];
  const twice = addJoin(once, onceNames, companyKey, tableColumns);
  const twiceNames = [
    "value",
    "entity_id",
    "id",
    "name",
    "company_id",
    "company.id",
    "company.name",
    "company",
  ];

  test("a nested join goes through the first one", () => {
    expect(twice).toContain(
      "LEFT JOIN public.entity AS entity ON entity.id = customer_datapoint.entity_id\nLEFT JOIN public.company AS company ON company.id = entity.company_id\nWHERE",
    );
    expect(twice).toContain(
      'entity.company_id,\n  company.id AS "company.id",\n  company.name AS "company.name",\n  company\n',
    );
    expect(joinedKeys(twice, twiceNames, [entityKey, companyKey, key("company", "x")])).toEqual([
      entityKey.name,
      companyKey.name,
    ]);
  });

  test("removing the nested join only removes its own part", () => {
    expect(removeJoin(twice, twiceNames, companyKey)).toBe(once);
  });

  test("removing a join removes the joins, filters and sort keys through it", () => {
    let sql = setFilter(twice, twiceNames, 6, { operator: "equals", value: "Acme" });
    sql = setSort(sql, twiceNames, 3, false);
    expect(sql).toContain(`WHERE company = 'AB' AND company.name = 'Acme'`);
    expect(sql).toContain("ORDER BY entity.name, value DESC");
    expect(removeJoin(sql, twiceNames, entityKey)).toBe(`SELECT
  value->>'value' AS value,
  customer_datapoint.entity_id,
  company
FROM "public"."customer_datapoint"
WHERE company = 'AB'
ORDER BY value DESC`);
  });

  test("joins written by the old generator are recognized and removed", () => {
    const sql = `SELECT
  t."entity_id",
  e0."name" AS "entity.name",
  t."company"
FROM "public"."customer_datapoint" AS t
LEFT JOIN "public"."entity" AS e0 ON t."entity_id" = e0."id"
WHERE e0."name" = 'x'
ORDER BY t."company" ASC, t."id"`;
    const generated = ["entity_id", "entity.name", "company"];
    expect(joinedKeys(sql, generated, [entityKey])).toEqual([entityKey.name]);
    expect(removeJoin(sql, generated, entityKey)).toBe(`SELECT
  t."entity_id",
  t."company"
FROM "public"."customer_datapoint" AS t
ORDER BY t."company" ASC, t."id"`);
  });

  test("a join written differently is not taken for the key's", () => {
    const sql = "SELECT t.entity_id FROM customer_datapoint t JOIN entity e ON e.id = t.entity_id";
    expect(joinedKeys(sql, ["entity_id"], [entityKey])).toEqual([]);
    expect(removeJoin(sql, ["entity_id"], entityKey)).toBe(sql);
  });
});

describe("edit targets", () => {
  const origin = (table: string, column: string, primaryKey = ["id"]) => ({
    schema: "public",
    table,
    column,
    primaryKey,
  });

  test("columns are editable when their table's key is in the result", () => {
    const targets = editTargets(datapoints, names, [
      null,
      origin("customer_datapoint", "entity_id"),
      origin("customer_datapoint", "company"),
    ]);
    expect(targets).toEqual([null, null, null]);

    const withKey = editTargets(
      "SELECT id, company, value->>'value' AS v FROM customer_datapoint",
      ["id", "company", "v"],
      [origin("customer_datapoint", "id"), origin("customer_datapoint", "company"), null],
    );
    expect(withKey[1]).toMatchObject({ column: "company", key: [{ column: "id", index: 0 }] });
    expect(withKey[2]).toBeNull();
  });

  test("each occurrence of a table joined to itself uses its own key", () => {
    const sql =
      'SELECT staff.id, staff.name, manager.id AS "manager.id", manager.name AS "manager.name" FROM staff LEFT JOIN public.staff AS manager ON manager.id = staff.manager_id';
    const targets = editTargets(
      sql,
      ["id", "name", "manager.id", "manager.name"],
      [
        origin("staff", "id"),
        origin("staff", "name"),
        origin("staff", "id"),
        origin("staff", "name"),
      ],
    );
    expect(targets[1]).toMatchObject({ instance: "staff", key: [{ column: "id", index: 0 }] });
    expect(targets[3]).toMatchObject({ instance: "manager", key: [{ column: "id", index: 2 }] });
  });

  test("a composite key needs all its columns", () => {
    const pair = (column: string) => origin("pair", column, ["y", "x"]);
    expect(
      editTargets("SELECT x, label FROM pair", ["x", "label"], [pair("x"), pair("label")])[1],
    ).toBeNull();
    expect(
      editTargets(
        "SELECT x, y, label FROM pair",
        ["x", "y", "label"],
        [pair("x"), pair("y"), pair("label")],
      )[2],
    ).toMatchObject({
      key: [
        { column: "y", index: 1 },
        { column: "x", index: 0 },
      ],
    });
  });

  test("subqueries over the same table are told apart by their alias", () => {
    const sql =
      "SELECT a.id, b.id AS id2, a.name FROM (SELECT * FROM staff) a, (SELECT * FROM staff) b";
    const targets = editTargets(
      sql,
      ["id", "id2", "name"],
      [origin("staff", "id"), origin("staff", "id"), origin("staff", "name")],
    );
    expect(targets[2]).toMatchObject({ instance: "a", key: [{ column: "id", index: 0 }] });
  });
});
