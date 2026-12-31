import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { KeptSame } from "./kept-same.js";

let dir = "";
let clock = 0;
beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "ganger-kept-"));
  clock = 1;
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

function pc(name: string, items: Record<string, unknown>, isKept = () => true) {
  const values = new Map(Object.entries(items));
  const writes: string[] = [];
  const kept = new KeptSame(
    path.join(dir, name),
    {
      template: {
        read: async () => new Map(values),
        write: async (id, value) => {
          writes.push(id);
          if (value === null) values.delete(id);
          // Each PC keeps its own folder in it, as a project's path does.
          else values.set(id, { ...(value as object), folder: name });
        },
      },
    },
    () => clock,
    isKept,
  );
  return { kept, values, writes };
}
type Pc = ReturnType<typeof pc>;

async function exchange(from: Pc, to: Pc) {
  const { newer, wanted } = await to.kept.answer((await from.kept.offer()).index);
  await from.kept.apply(newer);
  await to.kept.apply(await from.kept.pick(wanted));
}

it("brings both PCs to the later version, deletions included", async () => {
  const desk = pc("desk", { a: { text: "desk" }, b: { text: "only desk" } });
  const lap = pc("lap", {});
  await exchange(desk, lap);
  expect(lap.values.get("a")).toEqual({ text: "desk", folder: "lap" });

  // Apart for a while: the laptop edits one and the desk deletes the other.
  clock = 2;
  lap.values.set("a", { text: "edited on lap" });
  desk.values.delete("b");
  await lap.kept.scan();
  await desk.kept.scan();
  clock = 3;
  await exchange(lap, desk);
  expect(desk.values.get("a")).toMatchObject({ text: "edited on lap" });
  expect(lap.values.has("b")).toBe(false);
});

it("does not send the same thing back and forth", async () => {
  const desk = pc("desk", { a: { text: "one" } });
  const lap = pc("lap", {});
  for (let round = 0; round < 3; round += 1) {
    clock += 1;
    await exchange(desk, lap);
    await exchange(lap, desk);
  }
  expect([...desk.writes, ...lap.writes]).toEqual(["a"]);
});

it("neither sends nor takes what one PC keeps to itself, until it is shared again", async () => {
  let shared = false;
  const desk = pc("desk", { a: { text: "desk" } }, () => shared);
  const lap = pc("lap", { b: { text: "lap" } });
  await exchange(desk, lap);
  await exchange(lap, desk);
  expect([[...desk.values.keys()], [...lap.values.keys()]]).toEqual([["a"], ["b"]]);
  shared = true;
  await exchange(lap, desk);
  expect([[...desk.values.keys()], [...lap.values.keys()]]).toEqual([
    ["a", "b"],
    ["b", "a"],
  ]);
});
