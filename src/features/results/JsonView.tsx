import { jsonTokens, prettyJson, type JsonTokenKind } from "./json";

const tokenClass: Record<JsonTokenKind, string> = {
  key: "text-brand-300",
  string: "text-success-300",
  number: "text-key",
  literal: "text-brand-400",
  punctuation: "text-ink-500",
};

/** Indented and coloured JSON, or the text as it is when it isn't JSON. Needs `white-space: pre-wrap` around it. */
export function JsonView({ text }: { text: string }) {
  const pretty = prettyJson(text);
  const tokens = jsonTokens(pretty);
  if (!tokens) return <>{text}</>;
  let rest = pretty;
  return (
    <>
      {tokens.map((token, i) => {
        const at = rest.indexOf(token.text);
        const space = rest.slice(0, at);
        rest = rest.slice(at + token.text.length);
        return (
          <span key={i}>
            {space}
            <span className={tokenClass[token.kind]}>{token.text}</span>
          </span>
        );
      })}
    </>
  );
}
