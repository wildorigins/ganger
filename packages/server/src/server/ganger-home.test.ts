import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";

import { resolveGangerHome } from "./ganger-home.js";
describe("resolveGangerHome", () => {
  test("resolves GANGER_HOME without creating it", () => {
    const parent = mkdtempSync(path.join(tmpdir(), "ganger-home-parent-"));
    const gangerHome = path.join(parent, "home");
    try {
      expect(resolveGangerHome({ GANGER_HOME: gangerHome })).toBe(gangerHome);
      expect(existsSync(gangerHome)).toBe(false);
    } finally {
      rmSync(parent, { recursive: true, force: true });
    }
  });
});
