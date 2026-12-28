import { describe, expect, it } from "vitest";
import { describeContext, formatTokens } from "./chat-context";

describe("formatTokens", () => {
  it("shortens thousands and millions", () => {
    expect([142, 8000, 21_887, 999_960, 1_000_000].map(formatTokens)).toEqual([
      "142",
      "8k",
      "21.9k",
      "1M",
      "1M",
    ]);
  });
});

describe("describeContext", () => {
  it("gives each part its share of the window and drops the empty ones", () => {
    expect(
      describeContext({
        usedTokens: 20_100,
        maxTokens: 200_000,
        parts: [
          { name: "System prompt", tokens: 100 },
          { name: "Skills", tokens: 0 },
          { name: "Messages", tokens: 20_000 },
        ],
        memoryFiles: [],
      }),
    ).toEqual([
      { name: "System prompt", tokens: "100", share: "<0.1%" },
      { name: "Messages", tokens: "20k", share: "10%" },
    ]);
  });
});
