import { describe, expect, test } from "vitest";
import { formatShellInput, formatShellOutput, readShellTranscriptText } from "./shell-command.js";

describe("a command typed after !", () => {
  test("comes back as it was typed", () => {
    const command = `echo "<b>" && ls > out.txt`;
    expect(readShellTranscriptText(formatShellInput(command))).toEqual({ command });
  });

  test("keeps what it printed, errors last", () => {
    const content = [
      { type: "text", text: formatShellOutput({ stdout: "a < b", stderr: "oops" }) },
    ];
    expect(readShellTranscriptText(content)).toEqual({ output: "a < b\noops" });
  });

  test("reads one the terminal wrote", () => {
    expect(readShellTranscriptText("<bash-input> git status</bash-input>")).toEqual({
      command: "git status",
    });
  });

  test("leaves a message that only mentions the tags alone", () => {
    expect(readShellTranscriptText("What does <bash-input>ls</bash-input> mean?")).toBeNull();
    expect(readShellTranscriptText("hello")).toBeNull();
  });
});
