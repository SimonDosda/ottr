import { describe, expect, it } from "vitest";
import { resultLabel, shownFirst } from "./sandbox";

describe("resultLabel", () => {
  it("counts returned rows", () => {
    expect(resultLabel({ columns: ["a"], rows: [["1"]], rowCount: 1 })).toBe("1 row");
    expect(resultLabel({ columns: ["a"], rows: [], rowCount: 0 })).toBe("0 rows");
  });

  it("counts affected rows of statements that return none", () => {
    expect(resultLabel({ columns: null, rows: [], rowCount: 3 })).toBe("3 rows affected");
    expect(resultLabel({ columns: null, rows: [], rowCount: 0 })).toBe("Done");
  });
});

describe("shownFirst", () => {
  const rows = { columns: ["a"], rows: [], rowCount: 0 };
  const command = { columns: null, rows: [], rowCount: 1 };

  it("shows the last statement that returned rows", () => {
    expect(shownFirst([command, rows, rows, command])).toBe(2);
  });

  it("shows the last statement when none returned rows", () => {
    expect(shownFirst([command, command])).toBe(1);
  });
});
