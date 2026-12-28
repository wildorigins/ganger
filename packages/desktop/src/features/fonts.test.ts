import { describe, expect, it } from "vitest";
import { parseFontFamilies } from "./fonts";

describe("parseFontFamilies", () => {
  it("lists each family once, by its own name", () => {
    expect(
      parseFontFamilies(
        "JetBrains Mono,JetBrains Mono Medium\nCascadia Code\nJetBrains Mono\nNoto Sans Mono CJK JP\n\n",
      ),
    ).toEqual(["Cascadia Code", "JetBrains Mono", "Noto Sans Mono CJK JP"]);
  });
});
