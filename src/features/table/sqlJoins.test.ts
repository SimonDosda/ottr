import { describe, expect, test } from "vitest";
import { addJoin, joinedKeys, removeJoin, type JoinKey } from "./sqlJoins";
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

  test("a join written differently is not taken for the key's", () => {
    const sql = "SELECT t.entity_id FROM customer_datapoint t JOIN entity e ON e.id = t.entity_id";
    expect(joinedKeys(sql, ["entity_id"], [entityKey])).toEqual([]);
    expect(removeJoin(sql, ["entity_id"], entityKey)).toBe(sql);
  });
});
