import { execFile } from "node:child_process";
import { mkdir, mkdtemp, rm, stat, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { DEFAULT_CLEANUP_SETTINGS, type CleanupSettings } from "@ganger/protocol/settings-pages";
import {
  homeRelative,
  listJobFolders,
  StorageService,
  whyFolderIsKept,
  type StorageAgent,
  type StorageWorkspace,
} from "./storage.js";

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.parse("2026-11-14T12:00:00Z");
const daysAgo = (days: number) => new Date(NOW - days * DAY).toISOString();
const execFileAsync = promisify(execFile);
const git = (cwd: string, ...args: string[]) =>
  execFileAsync("git", ["-C", cwd, "-c", "user.name=T", "-c", "user.email=t@example.com", ...args]);
const exists = (target: string) =>
  stat(target).then(
    () => true,
    () => false,
  );

describe("storage", () => {
  let home: string;
  let root: string;
  let repo: string;

  beforeEach(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), "ganger-storage-"));
    root = path.join(home, "worktrees");
    repo = path.join(home, "projects", "app");
    await mkdir(repo, { recursive: true });
    await mkdir(root, { recursive: true });
    await writeFile(path.join(repo, "README.md"), "hello");
    await git(repo, "init", "-q", "-b", "main");
    await git(repo, "add", "-A");
    await git(repo, "commit", "-q", "-m", "start");
  });

  afterEach(async () => {
    await rm(home, { recursive: true, force: true });
  });

  /** A real job folder: a git worktree of the project, under the worktrees root. */
  async function jobFolder(project: string, name: string, bytes = 4096): Promise<string> {
    const folder = path.join(root, project, name);
    await mkdir(path.dirname(folder), { recursive: true });
    await git(repo, "worktree", "add", "-q", "-b", `${project}-${name}`, folder);
    await writeFile(path.join(folder, "file"), Buffer.alloc(bytes));
    return folder;
  }

  function service(input: {
    workspaces: StorageWorkspace[];
    agents?: StorageAgent[];
    settings?: Partial<CleanupSettings>;
  }) {
    const removedFolders: string[] = [];
    const removedAgents: string[] = [];
    const storage = new StorageService({
      gangerHome: home,
      worktreesRoot: root,
      settings: () => ({ ...DEFAULT_CLEANUP_SETTINGS, ...input.settings }),
      listWorkspaces: async () => input.workspaces,
      removeFolder: async (workspace) => {
        removedFolders.push(workspace.workspaceId);
        await rm(workspace.folder!, { recursive: true, force: true });
      },
      listAgents: async () => input.agents ?? [],
      removeAgent: async (id) => {
        removedAgents.push(id);
      },
      now: () => NOW,
    });
    return { storage, removedFolders, removedAgents };
  }

  it("counts job folders one level under each project", async () => {
    await jobFolder("abc", "one");
    await jobFolder("abc", "two");
    await jobFolder("def", "three");
    expect((await listJobFolders(root)).length).toBe(3);
    const { storage } = service({ workspaces: [] });
    const usage = await storage.usage();
    expect(usage.jobFolders.count).toBe(3);
    expect(usage.jobFolders.bytes).toBeGreaterThan(0);
  });

  it("shows the home folder as ~", () => {
    expect(homeRelative("/home/dan/.ganger/worktrees", "/home/dan")).toBe("~/.ganger/worktrees");
    expect(homeRelative("/srv/jobs", "/home/dan")).toBe("/srv/jobs");
  });

  it("removes merged folders after their days and thrown away jobs with their chats", async () => {
    const merged = await jobFolder("p", "merged");
    const fresh = await jobFolder("p", "fresh");
    const thrown = await jobFolder("p", "thrown");
    const active = await jobFolder("p", "active");
    const { storage, removedFolders, removedAgents } = service({
      workspaces: [
        { workspaceId: "merged", folder: merged, archivedAt: daysAgo(8), merged: async () => true },
        { workspaceId: "fresh", folder: fresh, archivedAt: daysAgo(2), merged: async () => true },
        {
          workspaceId: "thrown",
          folder: thrown,
          archivedAt: daysAgo(2),
          merged: async () => false,
        },
        { workspaceId: "active", folder: active, archivedAt: null, merged: async () => false },
      ],
      agents: [
        { id: "a1", workspaceId: "thrown", archivedAt: daysAgo(2), lastActivityAt: daysAgo(2) },
        { id: "a2", workspaceId: "merged", archivedAt: daysAgo(8), lastActivityAt: daysAgo(8) },
        { id: "a3", workspaceId: null, archivedAt: daysAgo(200), lastActivityAt: daysAgo(200) },
        { id: "a4", workspaceId: null, archivedAt: null, lastActivityAt: daysAgo(400) },
      ],
    });
    const result = await storage.cleanUp();
    expect(removedFolders.sort()).toEqual(["merged", "thrown"]);
    expect(removedAgents.sort()).toEqual(["a1", "a3"]);
    expect(result.removed).toBe(2);
    expect(result.freedBytes).toBeGreaterThan(0);
    expect((await storage.usage()).lastCleanup?.removed).toBe(2);
  });

  it("keeps everything when the days are set to keep for good", async () => {
    const merged = await jobFolder("p", "merged");
    const { storage, removedFolders } = service({
      workspaces: [
        {
          workspaceId: "merged",
          folder: merged,
          archivedAt: daysAgo(400),
          merged: async () => true,
        },
      ],
      settings: { mergedJobFolderDays: null },
    });
    await storage.cleanUp();
    expect(removedFolders).toEqual([]);
  });

  it("removes the oldest merged folders first when over the limit", async () => {
    const older = await jobFolder("p", "older", 64 * 1024);
    const newer = await jobFolder("p", "newer", 64 * 1024);
    const { storage, removedFolders } = service({
      workspaces: [
        { workspaceId: "newer", folder: newer, archivedAt: daysAgo(1), merged: async () => true },
        { workspaceId: "older", folder: older, archivedAt: daysAgo(3), merged: async () => true },
      ],
      settings: { limitBytes: 100 * 1024 },
    });
    await storage.cleanUp();
    expect(removedFolders).toEqual(["older"]);
  });

  describe("never deletes what is not a Ganger job folder", () => {
    const mergedLongAgo = (workspaceId: string, folder: string): StorageWorkspace => ({
      workspaceId,
      folder,
      archivedAt: daysAgo(30),
      merged: async () => true,
    });

    it("keeps a project folder a record wrongly calls a job folder", async () => {
      const { storage, removedFolders } = service({
        workspaces: [mergedLongAgo("project", repo)],
      });
      await storage.cleanUp();
      expect(removedFolders).toEqual([]);
      expect(await exists(path.join(repo, "README.md"))).toBe(true);
      expect(await whyFolderIsKept(repo, root)).toMatch(/not inside Ganger's worktrees root/);
    });

    it("keeps a folder reached through a link that points out of the root", async () => {
      const link = path.join(root, "abc", "escape");
      await mkdir(path.dirname(link), { recursive: true });
      await symlink(repo, link);
      const { storage, removedFolders } = service({
        workspaces: [mergedLongAgo("linked", link)],
      });
      await storage.cleanUp();
      expect(removedFolders).toEqual([]);
      expect(await exists(path.join(repo, "README.md"))).toBe(true);
      expect(await whyFolderIsKept(link, root)).toMatch(/not inside Ganger's worktrees root/);
    });

    it("keeps a path with '..' in it, even when it would land inside the root", async () => {
      const folder = await jobFolder("abc", "real");
      const dotted = path.join(root, "abc", "..", "abc", "real");
      const sneaky = `${root}/abc/../abc/real`;
      expect(await whyFolderIsKept(sneaky, root)).toMatch(/not a plain absolute path/);
      const { storage, removedFolders } = service({
        workspaces: [mergedLongAgo("dotted", sneaky)],
      });
      await storage.cleanUp();
      expect(removedFolders).toEqual([]);
      expect(await exists(folder)).toBe(true);
      expect(dotted).toBe(folder);
    });

    it("keeps a repository's main working tree, even inside the root", async () => {
      const inside = path.join(root, "abc", "checkout");
      await mkdir(inside, { recursive: true });
      await writeFile(path.join(inside, "README.md"), "mine");
      await git(inside, "init", "-q", "-b", "main");
      await git(inside, "add", "-A");
      await git(inside, "commit", "-q", "-m", "start");
      const { storage, removedFolders } = service({
        workspaces: [mergedLongAgo("main", inside)],
      });
      await storage.cleanUp();
      expect(removedFolders).toEqual([]);
      expect(await exists(path.join(inside, "README.md"))).toBe(true);
      expect(await whyFolderIsKept(inside, root)).toMatch(/main working tree/);
    });

    it("keeps a folder inside the root that git does not list as a worktree", async () => {
      const stray = path.join(root, "abc", "stray");
      await mkdir(stray, { recursive: true });
      await writeFile(path.join(stray, "notes.txt"), "keep me");
      expect(await whyFolderIsKept(stray, root)).toMatch(/not a git worktree|does not list/);
      expect(await whyFolderIsKept(path.join(await jobFolder("abc", "ok"), "."), root)).toBeNull();
    });
  });
});
