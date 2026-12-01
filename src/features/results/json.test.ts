import { describe, expect, it } from "vitest";
import { compactJson, jsonTokens, prettyJson } from "./json";

describe("prettyJson", () => {
  it("indents objects and arrays by two spaces", () => {
    expect(prettyJson('{"plan": "pro", "tags": [1, 2]}')).toBe(
      '{\n  "plan": "pro",\n  "tags": [\n    1,\n    2\n  ]\n}',
    );
  });

  it("keeps empty objects and arrays on one line", () => {
    expect(prettyJson('{"a": {}, "b": []}')).toBe('{\n  "a": {},\n  "b": []\n}');
  });

  it("leaves scalars as they are", () => {
    expect(prettyJson('"text"')).toBe('"text"');
    expect(prettyJson("42")).toBe("42");
  });

  it("returns text that isn't JSON unchanged", () => {
    expect(prettyJson("{not json")).toBe("{not json");
  });
});

describe("compactJson", () => {
  it("removes whitespace between tokens", () => {
    expect(compactJson('{\n  "a": [ 1, 2 ],\n  "b": null\n}')).toBe('{"a":[1,2],"b":null}');
  });

  it("keeps whitespace and punctuation inside strings", () => {
    expect(compactJson('{ "a b": "x, y: {z}" }')).toBe('{"a b":"x, y: {z}"}');
  });

  it("keeps escaped quotes inside strings", () => {
    expect(compactJson('{ "say": "he said \\"hi\\"" }')).toBe('{"say":"he said \\"hi\\""}');
  });

  it("keeps numbers exactly as written", () => {
    expect(compactJson('{ "id": 12345678901234567890, "price": 1.50, "e": -2E+3 }')).toBe(
      '{"id":12345678901234567890,"price":1.50,"e":-2E+3}',
    );
  });

  it("keeps repeated keys", () => {
    expect(compactJson('{ "a": 1, "a": 2 }')).toBe('{"a":1,"a":2}');
  });

  it("undoes prettyJson", () => {
    const text = '{"a":{"b":[true,false,null,{}]},"c":"d"}';
    expect(compactJson(prettyJson(text))).toBe(text);
  });
});

describe("jsonTokens", () => {
  it("tells keys from string values", () => {
    expect(jsonTokens('{"k": "v", "n": 1, "t": true}')?.filter((t) => t.kind !== "punctuation")).toEqual([
      { kind: "key", text: '"k"' },
      { kind: "string", text: '"v"' },
      { kind: "key", text: '"n"' },
      { kind: "number", text: "1" },
      { kind: "key", text: '"t"' },
      { kind: "literal", text: "true" },
    ]);
  });

  it("is null for invalid JSON", () => {
    expect(jsonTokens('{"a": }')).toBeNull();
  });
});
