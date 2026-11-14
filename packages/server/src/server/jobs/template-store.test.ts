import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { JobTemplateInput } from "@ganger/protocol/jobs-messages";
import { TemplateStore, templateCadence, type TemplateSchedules } from "./template-store.js";

function fakeSchedules() {
  const calls: string[] = [];
  const live = new Set<string>();
  let next = 1;
  const schedules: TemplateSchedules = {
    create: async (input) => {
      const id = `s${next++}`;
      live.add(id);
      calls.push(`create ${id} ${input.cadence.type === "cron" ? input.cadence.expression : ""}`);
      return { id } as Awaited<ReturnType<TemplateSchedules["create"]>>;
    },
    update: async (input) => {
      if (!live.has(input.id)) throw new Error("Schedule not found");
      calls.push(`update ${input.id}`);
      return { id: input.id } as Awaited<ReturnType<TemplateSchedules["update"]>>;
    },
    delete: async (id) => {
      if (!live.delete(id)) throw new Error("Schedule not found");
      calls.push(`delete ${id}`);
    },
  };
  return { schedules, calls, live };
}

const base: JobTemplateInput = {
  name: "Update dependencies",
  description: "Update packages, fix anything that breaks, and run the tests.",
  prompt: "Update the packages and fix what breaks.",
  provider: "claude",
  model: null,
  projectRoot: "/projects/booking-app",
  schedule: null,
};

describe("templateCadence", () => {
  test("turns days and a time into a cron line in the daemon's time zone", () => {
    expect(templateCadence({ days: [1], time: "09:00" }, "Europe/London")).toEqual({
      type: "cron",
      expression: "0 9 * * 1",
      timezone: "Europe/London",
    });
    expect(templateCadence({ days: [5, 1, 3, 2, 4], time: "16:30" }, "UTC").expression).toBe(
      "30 16 * * 1,2,3,4,5",
    );
    expect(templateCadence({ days: [0, 1, 2, 3, 4, 5, 6], time: "07:05" }, "UTC").expression).toBe(
      "5 7 * * *",
    );
  });
});

describe("TemplateStore", () => {
  let home: string;
  beforeEach(() => {
    home = mkdtempSync(path.join(tmpdir(), "templates-"));
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  test("saves templates to templates.json and reads them back", async () => {
    const { schedules } = fakeSchedules();
    const store = new TemplateStore({ gangerHome: home, schedules });
    const [saved] = await store.save(base);
    expect(saved).toMatchObject({ name: "Update dependencies", scheduleId: null });
    const again = new TemplateStore({ gangerHome: home, schedules });
    expect(await again.list()).toEqual([saved]);
    expect(
      JSON.parse(readFileSync(path.join(home, "templates.json"), "utf8")).templates,
    ).toHaveLength(1);
  });

  test("a schedule adds an entry under Schedules, keeps it in step, and removes it", async () => {
    const { schedules, calls, live } = fakeSchedules();
    const store = new TemplateStore({ gangerHome: home, schedules, timezone: () => "UTC" });
    const [created] = await store.save({ ...base, schedule: { days: [1], time: "09:00" } });
    expect(created!.scheduleId).toBe("s1");
    await store.save({ ...base, id: created!.id, schedule: { days: [5], time: "16:00" } });
    await store.save({ ...base, id: created!.id, schedule: null });
    expect(calls).toEqual(["create s1 0 9 * * 1", "update s1", "delete s1"]);
    expect(live.size).toBe(0);
    expect((await store.list())[0]!.scheduleId).toBeNull();
  });

  test("makes the schedule again when it was deleted under Schedules", async () => {
    const { schedules, live } = fakeSchedules();
    const store = new TemplateStore({ gangerHome: home, schedules, timezone: () => "UTC" });
    const [created] = await store.save({ ...base, schedule: { days: [1], time: "09:00" } });
    live.clear();
    const [updated] = await store.save({
      ...base,
      id: created!.id,
      schedule: { days: [2], time: "10:00" },
    });
    expect(updated!.scheduleId).toBe("s2");
  });

  test("deleting a template deletes its schedule", async () => {
    const { schedules, live } = fakeSchedules();
    const store = new TemplateStore({ gangerHome: home, schedules, timezone: () => "UTC" });
    const [created] = await store.save({ ...base, schedule: { days: [1], time: "09:00" } });
    expect(await store.delete(created!.id)).toEqual([]);
    expect(live.size).toBe(0);
  });

  test("refuses a template without a name, or a schedule without a project", async () => {
    const store = new TemplateStore({ gangerHome: home, schedules: fakeSchedules().schedules });
    await expect(store.save({ ...base, name: " " })).rejects.toThrow("name");
    await expect(
      store.save({ ...base, projectRoot: null, schedule: { days: [1], time: "09:00" } }),
    ).rejects.toThrow("project");
  });

  test("two saves at once both land", async () => {
    const store = new TemplateStore({ gangerHome: home, schedules: fakeSchedules().schedules });
    await Promise.all([store.save(base), store.save({ ...base, name: "Release notes" })]);
    expect((await store.list()).map((template) => template.name).sort()).toEqual([
      "Release notes",
      "Update dependencies",
    ]);
  });
});
