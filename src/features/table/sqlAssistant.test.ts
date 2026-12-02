import { describe, expect, it } from "vitest";
import type { TableColumn } from "../../bindings";
import { sqlFromAnswer, sqlPrompt } from "./sqlAssistant";

const column = (table: string, name: string, isPrimaryKey = false): TableColumn => ({
  schema: "public",
  table,
  name,
  dataType: "text",
  isPrimaryKey,
});

const table = { connectionId: "c", schema: "public", name: "users" };

describe("sqlPrompt", () => {
  it("describes every table's columns", () => {
    const prompt = sqlPrompt("recent orders", "SELECT * FROM users", [column("users", "id", true), column("orders", "total")], table);
    expect(prompt).toContain("public.users(id text primary key)");
    expect(prompt).toContain("public.orders(total text)");
    expect(prompt).toContain("The user's request: recent orders");
  });

  it("describes only the tables it needs when the schema is too large", () => {
    const many = Array.from({ length: 2000 }, (_, i) => column(`filler_${i}`, `a_rather_long_column_name_${i}`));
    const columns = [column("users", "id"), column("orders", "total"), column("invoices", "amount"), ...many];
    const prompt = sqlPrompt("orders per user", "SELECT * FROM users", columns, table);
    expect(prompt).toContain("public.users(id text)");
    expect(prompt).toContain("public.orders(total text)");
    expect(prompt).not.toContain("public.invoices(");
    expect(prompt).toMatch(/Other tables, columns not shown: .*public\.invoices/);
  });
});

describe("sqlFromAnswer", () => {
  it("takes the query out of a code fence", () => {
    expect(sqlFromAnswer("```sql\nSELECT 1\n```")).toBe("SELECT 1");
  });

  it("keeps a query without a fence as it is", () => {
    expect(sqlFromAnswer("SELECT 1")).toBe("SELECT 1");
  });
});
