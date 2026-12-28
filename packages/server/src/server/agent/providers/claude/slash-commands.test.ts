import { describe, expect, it } from "vitest";
import { toAgentSlashCommands, type ReportedSlashCommand } from "./slash-commands.js";

function command(name: string, rest: Partial<ReportedSlashCommand> = {}): ReportedSlashCommand {
  return { name, description: `About ${name}`, argumentHint: "", ...rest };
}

describe("toAgentSlashCommands", () => {
  it("groups built in commands, skills and plugins, the everyday ones first", () => {
    const commands = toAgentSlashCommands(
      [
        command("runpod:flash", { description: "(runpod) Write Python locally" }),
        command("release", { source: "project", description: "Ship it (project)" }),
        command("batch", { builtin: true }),
        command("mcp", { builtin: true }),
        command("compact", { builtin: true }),
      ],
      [],
    );
    expect(commands.map((entry) => [entry.group, entry.name])).toEqual([
      ["builtin", "compact"],
      ["builtin", "mcp"],
      ["builtin", "batch"],
      ["skill", "release"],
      ["plugin", "runpod:flash"],
    ]);
  });

  it("says where a skill or plugin command comes from once, not again in its description", () => {
    const [mine, synced, plugin] = toAgentSlashCommands(
      [
        command("a", {
          source: "user",
          description: "Does a (user)",
          descriptionEnding: " (user)",
        }),
        command("b", {
          source: "synced",
          description: "Does b (claude.ai sync)",
          descriptionEnding: " (claude.ai sync)",
        }),
        command("runpod:c", { description: "(runpod) Does c" }),
      ],
      [],
    );
    expect(mine).toMatchObject({ origin: "user", description: "Does a" });
    expect(synced).toMatchObject({ origin: "claude.ai", description: "Does b" });
    expect(plugin).toMatchObject({ origin: "runpod", description: "Does c" });
  });

  it("prefers the line written for the menu", () => {
    const [entry] = toAgentSlashCommands(
      [command("simplify", { builtin: true, menuDescription: "Clean up the changed code" })],
      [],
    );
    expect(entry?.description).toBe("Clean up the changed code");
  });

  it("leaves out commands that only work in a terminal", () => {
    const names = ["heapdump", "color", "focus", "config", "__remote-workflow", "usage"];
    const commands = toAgentSlashCommands(
      names.map((name) => command(name, { builtin: true })),
      [],
    );
    expect(commands.map((entry) => entry.name)).toEqual(["usage"]);
  });

  it("names the Ganger screen that stands in for a terminal one", () => {
    const commands = toAgentSlashCommands(
      [command("agents", { builtin: true }), command("batch", { builtin: true })],
      [],
    );
    expect(commands.map((entry) => entry.action)).toEqual(["subagents", undefined]);
  });
});
