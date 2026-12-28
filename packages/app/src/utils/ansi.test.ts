import { describe, expect, it } from "vitest";
import { parseAnsi, stripAnsi } from "./ansi";

const ESC = "\u001b";

describe("parseAnsi", () => {
  it("splits text by colour and weight", () => {
    expect(parseAnsi(`a ${ESC}[1;32mgreen${ESC}[0m b ${ESC}[91mred`)).toEqual([
      { text: "a " },
      { text: "green", bold: true, color: 2 },
      { text: " b " },
      { text: "red", color: 9 },
    ]);
  });

  it("reads 256 and exact colours, and skips backgrounds", () => {
    expect(parseAnsi(`${ESC}[38;5;208mo${ESC}[38;2;1;2;3mx${ESC}[0;48;5;1my`)).toEqual([
      { text: "o", color: "rgb(255, 135, 0)" },
      { text: "x", color: "rgb(1, 2, 3)" },
      { text: "y" },
    ]);
  });
});

describe("stripAnsi", () => {
  it("keeps the words of a link and drops cursor moves", () => {
    expect(stripAnsi(`${ESC}]8;;https://a.b${ESC}\\link${ESC}]8;;${ESC}\\${ESC}[2K done`)).toBe(
      "link done",
    );
  });
});
