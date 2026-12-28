import { describe, expect, test } from "vitest";
import { readHookBlock } from "./hook-blocks.js";

describe("readHookBlock", () => {
  test("gives the reason a tool was refused", () => {
    expect(
      readHookBlock("PreToolUse:Bash hook error: [if [ -f x ]; then exit 2; fi]: Not here\n"),
    ).toBe("Not here");
  });

  test("gives the reason a message was refused, without repeating the message", () => {
    expect(
      readHookBlock(
        "UserPromptSubmit operation blocked by hook:\n[check.sh]: Not allowed\nAsk first\n\n\nOriginal prompt: do it",
      ),
    ).toBe("Not allowed\nAsk first");
  });

  test("leaves other errors alone", () => {
    expect(readHookBlock("Exit code 1\ncommand not found")).toBeNull();
    expect(readHookBlock("My hook error: nothing")).toBeNull();
  });
});
