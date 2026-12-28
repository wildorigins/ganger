import { AUTOMATIC_TITLE_LABEL } from "@ganger/protocol/agent-labels";
import { describe, expect, test } from "vitest";
import { resolveNameChange } from "./agent-names.js";

const named = { title: "Mine", labels: { [AUTOMATIC_TITLE_LABEL]: "Fix the build" } };

describe("resolveNameChange", () => {
  test("a typed name keeps the automatic title for later", () => {
    expect(resolveNameChange({ title: "Fix the build", labels: {} }, " Mine ", "typed")).toEqual({
      title: "Mine",
      labels: { [AUTOMATIC_TITLE_LABEL]: "Fix the build" },
    });
    expect(resolveNameChange(named, "Mine too", "typed")).toEqual({ title: "Mine too" });
  });

  test("an automatic title never replaces a typed name", () => {
    expect(resolveNameChange(named, "Repair CI", "automatic")).toEqual({
      labels: { [AUTOMATIC_TITLE_LABEL]: "Repair CI" },
    });
    expect(resolveNameChange({ title: null, labels: {} }, "Repair CI", "automatic")).toEqual({
      title: "Repair CI",
    });
  });

  test("an empty name puts the automatic title back", () => {
    expect(resolveNameChange(named, "  ", "typed")).toEqual({
      title: "Fix the build",
      labels: { [AUTOMATIC_TITLE_LABEL]: null },
    });
    const untitled = { title: "Mine", labels: { [AUTOMATIC_TITLE_LABEL]: "" } };
    expect(resolveNameChange(untitled, "", "typed").title).toBeNull();
    expect(resolveNameChange({ title: "Fix the build", labels: {} }, "", "typed")).toEqual({});
  });
});
