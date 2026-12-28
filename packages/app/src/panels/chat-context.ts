import type { AgentSessionDetailsPayload } from "@ganger/protocol/messages";

/** 21887 as "21.9k", 1000000 as "1M". */
export function formatTokens(tokens: number): string {
  if (tokens < 1000) return String(tokens);
  const [value, unit] = tokens < 999_950 ? [tokens / 1000, "k"] : [tokens / 1_000_000, "M"];
  return `${value.toFixed(1).replace(/\.0$/, "")}${unit}`;
}

function formatShare(tokens: number, maxTokens: number): string {
  if (maxTokens <= 0) return "";
  const share = (tokens / maxTokens) * 100;
  if (share > 0 && share < 0.1) return "<0.1%";
  return `${share.toFixed(1).replace(/\.0$/, "")}%`;
}

/** What fills the context, in the order the agent gives it, without the empty parts. */
export function describeContext(
  context: AgentSessionDetailsPayload["context"],
): Array<{ name: string; tokens: string; share: string }> {
  return context.parts.flatMap((part) =>
    part.tokens > 0
      ? [
          {
            name: part.name,
            tokens: formatTokens(part.tokens),
            share: formatShare(part.tokens, context.maxTokens),
          },
        ]
      : [],
  );
}
