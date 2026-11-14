import { execFile } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { startEgressProxy } from "./proxy.js";
import {
  SANDBOX_BWRAP_ARGS,
  buildAgentLaunch,
  buildMcpServerLaunch,
  detectSandbox,
  filesystemArgs,
  planSandboxFilesystem,
  writeSandboxEntry,
  writeSandboxLauncher,
  type SandboxFilesystem,
} from "./sandbox.js";

const execFileAsync = promisify(execFile);
const status = await detectSandbox();

// Real Bubblewrap with a made-up home, kept out of /tmp because the sandbox leaves /tmp writable.
describe.skipIf(!status.enforced)("sandboxed filesystem", () => {
  const bwrap = status.enforced ? status.bwrapPath : "";
  let root: string;
  let home: string;
  let gangerHome: string;
  let repo: string;
  let worktree: string;
  let otherProject: string;
  let launcher: string;
  let filesystem: SandboxFilesystem;

  const git = (cwd: string, ...args: string[]) =>
    execFileAsync("git", [
      "-C",
      cwd,
      "-c",
      "user.name=T",
      "-c",
      "user.email=t@example.com",
      ...args,
    ]);

  beforeAll(async () => {
    await mkdir("/var/tmp", { recursive: true });
    root = await mkdtemp("/var/tmp/ganger-fs-");
    home = path.join(root, "home");
    gangerHome = path.join(home, ".ganger");
    repo = path.join(home, "projects", "app");
    otherProject = path.join(home, "projects", "other");
    worktree = path.join(gangerHome, "worktrees", "abc", "job-one");
    for (const dir of [
      path.join(home, ".claude"),
      path.join(home, ".codex"),
      path.join(home, ".npm"),
      path.join(home, ".ssh"),
      path.join(home, ".local", "share", "keyrings"),
      path.join(home, ".mozilla"),
      path.join(gangerHome, "runtime"),
      repo,
      otherProject,
    ]) {
      await mkdir(dir, { recursive: true });
    }
    await writeFile(path.join(home, ".claude.json"), "{}");
    await writeFile(path.join(home, ".ssh", "id_ed25519"), "secret key");
    await writeFile(path.join(home, ".ssh", "known_hosts"), "github.com ssh-ed25519 AAAA");
    await writeFile(path.join(home, ".local", "share", "keyrings", "login.keyring"), "secret");
    await writeFile(path.join(gangerHome, "config.json"), '{"secret":true}');
    await writeFile(path.join(home, ".bashrc"), "# rc");
    await writeFile(path.join(repo, "README.md"), "hello");
    await git(repo, "init", "-q", "-b", "main");
    await git(repo, "add", "-A");
    await git(repo, "commit", "-q", "-m", "start");
    await git(repo, "worktree", "add", "-q", "-b", "job-one", worktree);
    launcher = await writeSandboxLauncher(path.join(gangerHome, "runtime"));
    filesystem = await planSandboxFilesystem({ home, gangerHome });
  });

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  /** Runs a shell line as a sandboxed agent started in `folder`; returns what it printed. */
  async function inSandbox(folder: string, line: string): Promise<string> {
    const { stdout } = await execFileAsync(
      "/bin/sh",
      [
        launcher,
        bwrap,
        folder,
        ...SANDBOX_BWRAP_ARGS,
        ...filesystemArgs(filesystem),
        "--chdir",
        folder,
        "--",
        "/bin/sh",
        "-c",
        line,
      ],
      { env: { ...process.env, HOME: home } },
    );
    return stdout.trim();
  }

  const tryWrite = (target: string) =>
    `if (echo x > '${target}') 2>/dev/null; then echo yes; else echo no; fi`;

  test("writes inside the job folder and commits, but nowhere else in the project", async () => {
    expect(await inSandbox(worktree, tryWrite(path.join(worktree, "new.txt")))).toBe("yes");
    expect(
      await inSandbox(
        worktree,
        "git add new.txt && git -c user.name=A -c user.email=a@example.com commit -q -m work && echo committed",
      ),
    ).toBe("committed");
    expect((await git(repo, "log", "--oneline", "job-one")).stdout).toContain("work");
    expect(await inSandbox(worktree, tryWrite(path.join(repo, "README.md")))).toBe("no");
    expect(await inSandbox(worktree, tryWrite(path.join(otherProject, "x")))).toBe("no");
  });

  test("keeps the repository's hooks and config read-only", async () => {
    const common = path.join(repo, ".git");
    expect(await inSandbox(worktree, tryWrite(path.join(common, "hooks", "pre-commit")))).toBe(
      "no",
    );
    expect(await inSandbox(worktree, tryWrite(path.join(common, "config")))).toBe("no");
  });

  test("lets agent programs write their own folders, caches and temp, and nothing else in home", async () => {
    expect(await inSandbox(worktree, tryWrite(path.join(home, ".claude", "state")))).toBe("yes");
    expect(await inSandbox(worktree, tryWrite(path.join(home, ".claude.json")))).toBe("yes");
    expect(await inSandbox(worktree, tryWrite(path.join(home, ".codex", "auth")))).toBe("yes");
    expect(await inSandbox(worktree, tryWrite(path.join(home, ".npm", "cache")))).toBe("yes");
    expect(await inSandbox(worktree, tryWrite("/tmp/ganger-fs-probe"))).toBe("yes");
    expect(await inSandbox(worktree, tryWrite(path.join(home, ".bashrc")))).toBe("no");
    expect(await inSandbox(worktree, tryWrite(path.join(home, ".profile")))).toBe("no");
    expect(await readFile(path.join(home, ".claude", "state"), "utf8")).toBe("x\n");
    await rm("/tmp/ganger-fs-probe", { force: true });
  });

  test("hides keys, keyrings, browser profiles and Ganger's own settings", async () => {
    const read = (target: string) =>
      `if cat '${target}' >/dev/null 2>&1; then echo seen; else echo hidden; fi`;
    expect(await inSandbox(worktree, read(path.join(home, ".ssh", "id_ed25519")))).toBe("hidden");
    expect(await inSandbox(worktree, read(path.join(home, ".ssh", "known_hosts")))).toBe("seen");
    expect(
      await inSandbox(
        worktree,
        read(path.join(home, ".local", "share", "keyrings", "login.keyring")),
      ),
    ).toBe("hidden");
    expect(await inSandbox(worktree, `ls -A '${path.join(home, ".mozilla")}' | wc -l`)).toBe("0");
    expect(await inSandbox(worktree, read(path.join(gangerHome, "config.json")))).toBe("hidden");
    expect(await inSandbox(worktree, read(launcher))).toBe("seen");
  });

  test("starts an MCP server on this PC with only the job folder writable", async () => {
    const launch = buildMcpServerLaunch(
      { bwrapPath: bwrap, filesystem },
      {
        command: "/bin/sh",
        args: [
          "-c",
          [
            tryWrite(path.join(worktree, "from-mcp.txt")),
            tryWrite(path.join(home, ".claude", "from-mcp")),
            tryWrite("/tmp/from-mcp"),
          ].join("; "),
        ],
      },
    );
    const line = [launch.command, ...launch.args]
      .map((part) => `'${part.replaceAll("'", `'"'"'`)}'`)
      .join(" ");
    const printed = await inSandbox(worktree, line);
    expect(printed.split("\n")).toEqual(["yes", "no", "yes"]);
    expect(await inSandbox(worktree, "ls /tmp/from-mcp 2>/dev/null || echo private")).toBe(
      "private",
    );
  });

  test("starts a whole agent launch: proxy reached from Ganger's hidden folder, job folder writable", async () => {
    const server: Server = createServer((_req, res) => res.end("allowed server"));
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    const port = typeof address === "object" && address ? address.port : 0;
    const proxy = await startEgressProxy({
      isAllowed: (host) => host === "127.0.0.1",
      onRequest: () => undefined,
      socketPath: path.join(gangerHome, "runtime", "egress.sock"),
    });
    try {
      const probe = path.join(worktree, "probe.mjs");
      await writeFile(
        probe,
        `import http from "node:http";
import fs from "node:fs";
const proxy = new URL(process.env.HTTPS_PROXY);
const body = await new Promise((resolve) => {
  const req = http.request({ host: proxy.hostname, port: proxy.port, path: "http://127.0.0.1:${port}/",
    headers: { "proxy-authorization": "Basic " + Buffer.from("agent:x").toString("base64") } },
    (res) => { let text = ""; res.on("data", (c) => (text += c)); res.on("end", () => resolve(text)); });
  req.on("error", (error) => resolve("error " + error.code));
  req.end();
});
let outside = "written";
try { fs.writeFileSync(${JSON.stringify(path.join(otherProject, "x"))}, "x"); } catch (error) { outside = error.code; }
fs.writeFileSync("inside.txt", "x");
process.stdout.write(JSON.stringify({ body, outside }));
`,
      );
      const launch = buildAgentLaunch(
        {
          bwrapPath: bwrap,
          nodePath: process.execPath,
          entryPath: await writeSandboxEntry(path.join(gangerHome, "runtime")),
          sshHelperPath: "",
          proxyPort: proxy.port,
          proxySocket: proxy.socketPath,
          daemonPort: null,
          daemonSocket: null,
          localPorts: [],
          filesystem,
          launcherPath: launcher,
        },
        {
          command: process.execPath,
          args: [probe],
          env: {
            PATH: process.env.PATH,
            HOME: home,
            GANGER_AGENT_ID: "a1",
            GANGER_AGENT_CWD: worktree,
          },
          cwd: worktree,
        },
      );
      const { stdout } = await execFileAsync(launch.command, launch.args, {
        env: launch.env as NodeJS.ProcessEnv,
        cwd: worktree,
      });
      expect(JSON.parse(stdout)).toEqual({ body: "allowed server", outside: "EROFS" });
      expect(await readFile(path.join(worktree, "inside.txt"), "utf8")).toBe("x");
    } finally {
      await proxy.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
