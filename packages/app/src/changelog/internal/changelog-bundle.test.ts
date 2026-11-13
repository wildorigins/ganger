import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { bundledChangelog } from "./changelog.gen";
import { parseChangelog } from "./parse-changelog";

const repoChangelog = readFileSync(
  path.resolve(__dirname, "../../../../../CHANGELOG.md"),
  "utf8",
).replace(/\r\n/g, "\n");

describe("bundled changelog", () => {
  it("matches CHANGELOG.md (run npm run build:changelog in packages/app after editing it)", () => {
    expect(bundledChangelog).toBe(repoChangelog);
  });

  it("has at least one release to show", () => {
    expect(parseChangelog(bundledChangelog).length).toBeGreaterThan(0);
  });
});
