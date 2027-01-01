import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { CHAT_LABEL } from "@ganger/protocol/agent-labels";
import { spawnProcess } from "../../utils/spawn.js";
import { detectSandbox } from "../egress/sandbox.js";
import { FakeLink } from "../linked-devices/fake-link.js";
import { DaemonClient } from "../test-utils/daemon-client.js";
import { createTestAgentClients } from "../test-utils/fake-agent-client.js";
import { createTestGangerDaemon, type TestGangerDaemon } from "../test-utils/ganger-daemon.js";
import { createScriptedAgentClient, type TurnScript } from "../test-utils/scripted-agent-client.js";
import { FakePhone, notificationsOn } from "./fake-phone.js";

const sandbox = await detectSandbox();
const WAIT = { timeout: 15_000 };
const claudeBefore = process.env.CLAUDE_CONFIG_DIR;

let dir: string;
let repo: string;
let daemon: TestGangerDaemon;
let client: DaemonClient;
let link: FakeLink;
let phone: FakePhone;
const scripts = new Map<string, TurnScript>();
const prompts: string[] = [];

function git(cwd: string, ...args: string[]): string {
  return execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
}

beforeAll(async () => {
  dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "ganger-phone-")));
  process.env.CLAUDE_CONFIG_DIR = path.join(dir, "claude");
  mkdirSync(process.env.CLAUDE_CONFIG_DIR);
  repo = path.join(dir, "shop");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "config", "user.email", "test@example.com");
  git(repo, "config", "user.name", "Test");
  writeFileSync(path.join(repo, "cart.js"), "one\ntwo\nthree\n");
  writeFileSync(path.join(repo, "old.js"), "gone\n");
  git(repo, "add", ".");
  git(repo, "commit", "-qm", "First");
  const play: TurnScript = async (turn) => {
    prompts.push(turn.prompt);
    const script = [...scripts].find(([start]) => turn.prompt.includes(start))?.[1];
    if (script) await script(turn);
    else turn.say("Done.");
  };
  daemon = await createTestGangerDaemon({
    listen: "0.0.0.0",
    agentClients: {
      ...createTestAgentClients(),
      claude: createScriptedAgentClient("claude", play),
      codex: createScriptedAgentClient("codex", play),
    },
  });
  client = new DaemonClient({
    url: `ws://127.0.0.1:${daemon.port}/ws`,
    appVersion: "999.0.0",
    clientId: crypto.randomUUID(),
  });
  await client.connect();
  await client.createWorkspace({ source: { kind: "directory", path: repo } });
  link = new FakeLink([
    { id: "desk", name: "studio-pc", type: "desktop", gangerHome: daemon.gangerHome },
    { id: "phone", name: "Pixel", type: "phone" },
    { id: "lap", name: "laptop", type: "laptop" },
  ]);
  await link.start();
}, 90_000);

afterAll(async () => {
  link?.stop();
  await client?.close();
  await daemon?.close();
  if (claudeBefore === undefined) delete process.env.CLAUDE_CONFIG_DIR;
  else process.env.CLAUDE_CONFIG_DIR = claudeBefore;
  rmSync(dir, { recursive: true, force: true });
}, 60_000);

beforeEach(async () => {
  scripts.clear();
  prompts.length = 0;
  phone = await FakePhone.open(link);
  await vi.waitFor(() => expect(phone.snapshot).toBeDefined(), WAIT);
});

afterEach(() => phone.close());

let jobs = 0;

/** A job in its own worktree whose agent plays `script`. */
async function startJob(title: string, script: TurnScript) {
  jobs += 1;
  const prompt = `${title} ${jobs}`;
  scripts.set(prompt, script);
  const made = await client.createWorkspace({
    source: { kind: "worktree", cwd: repo, worktreeSlug: `job-${jobs}`, baseBranch: "main" },
  });
  const { id: workspaceId, workspaceDirectory: cwd } = made.workspace!;
  const agent = await client.createAgent({
    provider: "claude",
    cwd,
    workspaceId,
    title,
    initialPrompt: prompt,
  });
  return { id: agent.id, cwd: cwd!, prompt };
}

const kindsIn = (id: string) => phone.chat(id).map((entry) => entry.kind);
const textsIn = (id: string) => phone.chat(id).map((entry) => entry.text);
const kindsFor = (id: string) => alertsFor(id).map((alert) => alert.kind);
const isPrompted = (text: string) => prompts.some((prompt) => prompt.includes(text));

/** A step the test lets a script take, once it got there. */
function gate() {
  let open = () => undefined as void;
  const passed = new Promise<void>((resolve) => (open = resolve));
  return { open: () => open(), passed };
}

async function reaches(id: string, state: string) {
  await vi.waitFor(() => expect(phone.job(id)?.state).toBe(state), WAIT);
  return phone.job(id)!;
}

const alertsFor = (id: string) => notificationsOn(link).open.filter((alert) => alert.job === id);

const ASK = {
  kind: "question" as const,
  name: "AskUserQuestion",
  input: {
    questions: [
      {
        question: "Which version?",
        header: "Version",
        options: [{ label: "20" }, { label: "22" }],
      },
      { question: "What name?", header: "Name", options: [], allowOther: true },
    ],
  },
};

describe("a phone's stream", () => {
  test("says hello, then the whole list, with what a new job can have", async () => {
    expect(phone.events[0]).toEqual({ event: "hello", data: { version: 1, name: "studio-pc" } });
    await vi.waitFor(() => expect(phone.snapshot?.projects).toHaveLength(1), WAIT);
    const { snapshot } = phone;
    expect(snapshot).toMatchObject({
      paused: false,
      projects: [{ name: "shop" }],
      agent: "claude",
    });
    expect(snapshot!.project).toBe(snapshot!.projects[0]!.id);
    expect(snapshot!.agents).toContainEqual({ id: "claude", name: "Claude Code" });
  });

  test("is for phones, and theirs is no other", async () => {
    const wrong = await Promise.all([
      link.openFrom("lap", "desk", { kind: "phone" }),
      link.openFrom("lap", "desk", { kind: "preview", job: "x", port: 80 }),
      link.openFrom("phone", "desk", { kind: "host" }),
      link.openFrom("phone", "desk", { kind: "share" }),
    ]);
    for (const socket of wrong) {
      let bytes = 0;
      socket.on("data", (data) => (bytes += data.length));
      await vi.waitFor(() => expect(socket.destroyed || socket.readableEnded).toBe(true), WAIT);
      expect(bytes).toBe(0);
    }
  });

  test("answers what it can't do with a code, and ends on what it can't read", async () => {
    expect(await phone.codeOf("job.fly", { id: "x" })).toBe("not_supported");
    expect(await phone.codeOf("constructor")).toBe("not_supported");
    expect(await phone.codeOf("job.stop", { id: "nobody" })).toBe("not_found");
    expect(await phone.codeOf("job.stop", { id: 7 })).toBe("failed");
    expect(await phone.codeOf("jobs.pause", { paused: "yes" })).toBe("failed");
    expect(await phone.codeOf("plan.start", { planId: "none" })).toBe("not_found");
    phone.socket.write("not json\n");
    await vi.waitFor(() => expect(phone.isClosed).toBe(true), WAIT);

    const long = await FakePhone.open(link);
    long.socket.write("x".repeat(1024 * 1024 + 10));
    await vi.waitFor(() => expect(long.isClosed).toBe(true), WAIT);
  });
});

describe("a job on the phone", () => {
  test("shows its work, takes a message and is stopped", async () => {
    const more = gate();
    const job = await startJob("Tidy the cart", async (turn) => {
      turn.item({
        type: "tool_call",
        callId: "1",
        name: "Bash",
        status: "running",
        error: null,
        detail: { type: "shell", command: "npm test" },
      });
      await more.passed;
      turn.say("Half way.");
      await turn.hold();
    });
    await vi.waitFor(() => expect(phone.job(job.id)?.line).toBe("Running the tests"), WAIT);
    expect(phone.job(job.id)).toMatchObject({
      title: "Tidy the cart",
      project: "shop",
      state: "working",
      agentName: "Claude Code",
    });
    const opened = await phone.ask("job.open", { id: job.id });
    expect(opened).toMatchObject({ job: { id: job.id }, preview: null, canMessage: true });
    await vi.waitFor(() => expect(kindsIn(job.id)).toEqual(["user", "tools"]), WAIT);
    more.open();
    await vi.waitFor(() => expect(phone.chat(job.id).at(-1)?.text).toBe("Half way."), WAIT);
    const [first, ...later] = phone.named("chat");
    expect(first!.reset).toBe(true);
    expect(later.every((chat) => !chat.reset)).toBe(true);
    expect(phone.chat(job.id)[1]!.tools).toEqual([
      { icon: "run", text: "npm test", result: null, failed: false },
    ]);

    await phone.ask("job.message", { id: job.id, text: "Make it wider" });
    await vi.waitFor(() => expect(prompts).toContain("Make it wider"), WAIT);
    await vi.waitFor(() => expect(textsIn(job.id)).toContain("Make it wider"), WAIT);
    await phone.ask("job.close", { id: job.id });

    const second = await startJob("Wait", (turn) => turn.hold());
    await reaches(second.id, "working");
    await phone.ask("job.stop", { id: second.id });
    expect(await reaches(second.id, "stopped")).toMatchObject({ error: null });
    expect(phone.snapshot!.upNext.map((entry) => entry.id)).toContain(second.id);
    await phone.ask("job.remove", { id: second.id });
    await vi.waitFor(() => expect(phone.job(second.id)).toBeUndefined(), WAIT);
    const history = await phone.ask<{ jobs: { id: string; outcome: string }[] }>("jobs.history", {
      query: "wait",
      limit: 10,
    });
    expect(history.jobs).toMatchObject([{ id: second.id, outcome: "stopped" }]);
  }, 60_000);

  test("asks its questions one at a time, and the agent hears all the answers once", async () => {
    const heard: unknown[] = [];
    const job = await startJob("Move to Node 22", async (turn) => {
      heard.push(await turn.ask(ASK));
      turn.say("Thanks.");
    });
    const { question } = await reaches(job.id, "needs_you");
    expect(question).toMatchObject({
      text: "Which version?",
      options: [
        { id: "0", label: "20" },
        { id: "1", label: "22" },
      ],
      freeText: false,
    });
    await vi.waitFor(() => expect(alertsFor(job.id)).toHaveLength(1), WAIT);
    expect(alertsFor(job.id)[0]).toMatchObject({
      kind: "question",
      requestId: question!.requestId,
    });
    const wrong = { id: job.id, requestId: question!.requestId, optionId: "9" };
    expect(await phone.codeOf("job.answer", wrong)).toBe("failed");

    const first = { id: job.id, requestId: question!.requestId, optionId: "1" };
    await phone.ask("job.answer", first);
    await vi.waitFor(() => expect(phone.job(job.id)?.question?.text).toBe("What name?"), WAIT);
    expect(await phone.codeOf("job.answer", first)).toBe("conflict");
    expect(heard).toEqual([]);

    // The link drops while the last answer is on its way, and the user tries once more.
    const last = {
      id: job.id,
      requestId: phone.job(job.id)!.question!.requestId,
      text: "Basket",
    };
    const lost = phone.codeOf("job.answer", last);
    await new Promise((resolve) => setTimeout(resolve, 5));
    link.dropStreams();
    expect(["lost", null]).toContain(await lost);
    await vi.waitFor(() => expect(heard).toHaveLength(1), WAIT);
    phone = await FakePhone.open(link);
    expect(await phone.codeOf("job.answer", last)).toBe("conflict");
    await reaches(job.id, "review");
    expect(heard).toEqual([
      {
        behavior: "allow",
        updatedInput: { ...ASK.input, answers: { Version: "22", Name: "Basket" } },
      },
    ]);
    await vi.waitFor(() => expect(kindsFor(job.id)).toEqual(["review"]), WAIT);
  }, 60_000);

  test("what the PC answers goes from the phone, and nothing is told twice", async () => {
    const job = await startJob("Install a package", async (turn) => {
      await turn.ask({ title: "Run a command", detail: { type: "shell", command: "npm i left" } });
    });
    const { question } = await reaches(job.id, "needs_you");
    expect(question).toMatchObject({ text: "Run a command\nnpm i left", freeText: false });
    expect(question!.options.map((option) => option.label)).toEqual(["Allow", "Don't allow"]);
    await vi.waitFor(() => expect(alertsFor(job.id)).toHaveLength(1), WAIT);
    const [alert] = alertsFor(job.id);

    link.setConnected(false);
    link.setConnected(true);
    await vi.waitFor(
      () => expect(link.packets.at(-1)?.packet.type).toBe("wildos.ganger.alerts"),
      WAIT,
    );
    const isShown = (id: string) => notificationsOn(link).shown.filter((shown) => shown === id);
    expect(isShown(alert!.id)).toHaveLength(1);

    await client.respondToPermissionAndWait(job.id, question!.requestId, { behavior: "allow" });
    await vi.waitFor(() => expect(kindsFor(job.id)).not.toContain("question"), WAIT);
    phone = await FakePhone.open(link);
    const late = { id: job.id, requestId: question!.requestId, optionId: "reject" };
    expect(await phone.codeOf("job.answer", late)).toBe("conflict");

    // Seen on the PC, a finished job is no longer news.
    await vi.waitFor(() => expect(alertsFor(job.id)[0]?.kind).toBe("review"), WAIT);
    await client.clearAgentAttention(job.id);
    await vi.waitFor(() => expect(alertsFor(job.id)).toEqual([]), WAIT);
    await reaches(job.id, "review");
  }, 60_000);

  test("an error needs the user", async () => {
    const job = await startJob("Break", () => {
      throw new Error("The model is overloaded");
    });
    expect((await reaches(job.id, "needs_you")).error).toContain("The model is overloaded");
    await vi.waitFor(() => expect(alertsFor(job.id)[0]?.kind).toBe("error"), WAIT);
  }, 30_000);
});

describe("a chat on the phone", () => {
  test("is listed while it works, asks and waits, and is never there to review", async () => {
    const more = gate();
    scripts.set("Talk it over", async (turn) => {
      await more.passed;
      turn.say("Here is what I think.");
    });
    scripts.set("And the name", async (turn) => {
      await turn.ask({ ...ASK, input: { questions: [ASK.input.questions[0]!] } });
      turn.say("Good.");
    });
    const chat = await client.createAgent({
      provider: "claude",
      cwd: repo,
      title: "Our plans",
      labels: { [CHAT_LABEL]: "1" },
      initialPrompt: "Talk it over",
    });
    expect(await reaches(chat.id, "working")).toMatchObject({ title: "Our plans", chat: true });
    expect(phone.snapshot!.active.map((entry) => entry.id)).toContain(chat.id);
    const opened = await phone.ask("job.open", { id: chat.id });
    expect(opened).toMatchObject({ job: { id: chat.id }, preview: null, canMessage: true });
    more.open();
    await reaches(chat.id, "idle");
    expect(phone.snapshot!.chats.map((entry) => entry.id)).toEqual([chat.id]);
    expect(phone.snapshot!.review.map((entry) => entry.id)).not.toContain(chat.id);
    await vi.waitFor(() => expect(textsIn(chat.id)).toContain("Here is what I think."), WAIT);
    expect(alertsFor(chat.id)).toEqual([]);

    await phone.ask("job.message", { id: chat.id, text: "And the name" });
    const asking = await reaches(chat.id, "needs_you");
    await vi.waitFor(() => expect(kindsFor(chat.id)).toEqual(["question"]), WAIT);
    await phone.ask("job.answer", {
      id: chat.id,
      requestId: asking.question!.requestId,
      optionId: asking.question!.options[0]!.id,
    });
    await reaches(chat.id, "idle");
    expect(await phone.codeOf("job.merge", { id: chat.id })).toBe("conflict");

    await client.archiveAgent(chat.id);
    await vi.waitFor(() => expect(phone.job(chat.id)).toBeUndefined(), WAIT);
  }, 60_000);
});

describe("reviewing on the phone", () => {
  /** An agent that commits one change, leaves another, adds a file and deletes one. */
  const work: TurnScript = (turn) => {
    if (!turn.prompt.startsWith("Round")) return turn.say("Changed.");
    writeFileSync(path.join(turn.cwd, "cart.js"), "one\nTWO\nthree\n");
    git(turn.cwd, "commit", "-qam", "Louder");
    writeFileSync(path.join(turn.cwd, "new.js"), "new\n");
    rmSync(path.join(turn.cwd, "old.js"));
    return turn.say("**Rounded** the prices.");
  };

  test("shows the changes, sends lines back, and merges once although the link drops", async () => {
    const job = await startJob("Round prices", work);
    await reaches(job.id, "review");
    const changes = await phone.ask("job.changes", { id: job.id });
    expect(changes).toMatchObject({ added: 2, removed: 2 });
    expect(changes.files).toEqual(
      expect.arrayContaining([
        { path: "cart.js", added: 1, removed: 1, status: "modified" },
        { path: "new.js", added: 1, removed: 0, status: "added" },
        { path: "old.js", added: 0, removed: 1, status: "deleted" },
      ]),
    );
    const diff = await phone.ask("job.diff", { id: job.id, path: "cart.js" });
    expect(diff.truncated).toBe(false);
    expect((diff.lines as object[]).slice(1)).toEqual([
      { kind: "context", old: 1, new: 1, text: "one" },
      { kind: "del", old: 2, new: null, text: "two" },
      { kind: "add", old: null, new: 2, text: "TWO" },
      { kind: "context", old: 3, new: 3, text: "three" },
    ]);
    expect(await phone.codeOf("job.diff", { id: job.id, path: "none.js" })).toBe("not_found");
    expect(await phone.ask("job.review", { id: job.id })).toMatchObject({
      summary: "Rounded the prices.",
      base: "main",
      canMerge: true,
    });

    const comment = { path: "cart.js", line: 2, side: "new", quote: "TWO", text: "Not so loud" };
    await phone.ask("job.sendBack", { id: job.id, comments: [comment] });
    await vi.waitFor(() => expect(prompts.at(-1)).toContain("Not so loud"), WAIT);
    expect(prompts.at(-1)).toContain("cart.js");
    await reaches(job.id, "review");
    const { checkpoints } = await phone.ask<{ checkpoints: { id: string; kind: string }[] }>(
      "job.checkpoints",
      { id: job.id },
    );
    expect(checkpoints.at(-1)?.kind).toBe("start");
    expect(await phone.codeOf("job.restore", { id: job.id, checkpointId: "x" })).toBe("not_found");

    const merge = phone.codeOf("job.merge", { id: job.id });
    const again = phone.codeOf("job.merge", { id: job.id });
    await new Promise((resolve) => setTimeout(resolve, 20));
    link.dropStreams();
    expect(await merge).toBe("lost");
    expect(await again).toBe("lost");
    phone = await FakePhone.open(link);
    expect(await phone.ask("job.merge", { id: job.id })).toEqual({ base: "main" });
    await vi.waitFor(() => expect(phone.snapshot).toBeDefined(), WAIT);
    await vi.waitFor(() => expect(phone.job(job.id)).toBeUndefined(), WAIT);
    expect(readFileSync(path.join(repo, "cart.js"), "utf8")).toBe("one\nTWO\nthree\n");
    expect(existsSync(path.join(repo, "new.js"))).toBe(true);
    expect(
      git(repo, "log", "--format=%s")
        .split("\n")
        .filter((line) => line === "Round prices"),
    ).toHaveLength(1);
    const { jobs: past } = await phone.ask<{ jobs: { id: string; outcome: string }[] }>(
      "jobs.history",
      {},
    );
    expect(past.find((entry) => entry.id === job.id)?.outcome).toMatch(/^merged/);
  }, 90_000);

  test("a clash leaves both sides as they were", async () => {
    const job = await startJob("Clash", (turn) => {
      writeFileSync(path.join(turn.cwd, "cart.js"), "mine\n");
      turn.say("Changed.");
    });
    await reaches(job.id, "review");
    writeFileSync(path.join(repo, "cart.js"), "yours\n");
    git(repo, "commit", "-qam", "Yours");
    expect(await phone.codeOf("job.merge", { id: job.id })).toBe("merge_conflict");
    expect(readFileSync(path.join(repo, "cart.js"), "utf8")).toBe("yours\n");
    expect(git(repo, "status", "--porcelain")).toBe("");
    expect(phone.job(job.id)?.state).toBe("review");
  }, 60_000);

  test("a job goes back to a checkpoint, and on to another agent", async () => {
    // The first checkpoint is of the folder as the agent found it.
    const saved = gate();
    const job = await startJob("Try things", async (turn) => {
      await saved.passed;
      if (turn.prompt.startsWith("Try")) writeFileSync(path.join(turn.cwd, "try.js"), "try\n");
      turn.say("Tried.");
    });
    const start = await vi.waitFor(async () => {
      const { checkpoints } = await phone.ask<{ checkpoints: { id: string; kind: string }[] }>(
        "job.checkpoints",
        { id: job.id },
      );
      expect(checkpoints).toMatchObject([{ kind: "start" }]);
      return checkpoints[0]!.id;
    }, WAIT);
    saved.open();
    await reaches(job.id, "review");
    await phone.ask("job.restore", { id: job.id, checkpointId: start });
    expect(existsSync(path.join(job.cwd, "try.js"))).toBe(false);

    expect(await phone.codeOf("job.handOff", { id: job.id, agent: "claude" })).toBe("conflict");
    expect(await phone.codeOf("job.handOff", { id: job.id, agent: "nobody" })).toBe("not_found");
    await phone.ask("job.handOff", { id: job.id, agent: "codex" });
    await vi.waitFor(() => expect(phone.job(job.id)).toBeUndefined(), WAIT);
    const { snapshot } = phone;
    const next = [...snapshot!.review, ...snapshot!.active].find(
      (entry) => entry.title === "Try things",
    );
    expect(next).toMatchObject({ agent: "codex", agentName: "Codex" });
    expect((await client.fetchAgent(next!.id))!.agent.cwd).toBe(job.cwd);
    const told = prompts.find((prompt) => prompt.startsWith("Another agent started this job"));
    expect(told).toContain(job.prompt);
    expect(told).toContain("Tried.");
  }, 60_000);
});

describe.skipIf(!sandbox.enforced)("an address off the list", () => {
  const PROBE = `import http from "node:http";
const proxy = new URL(process.env.HTTP_PROXY);
const user = decodeURIComponent(proxy.username) + ":" + proxy.password;
const headers = { "proxy-authorization": "Basic " + Buffer.from(user).toString("base64") };
const { hostname: host, port } = proxy;
http.request({ host, port, path: process.argv[2], headers }, (res) => {
  res.resume();
  process.stdout.write(String(res.statusCode));
}).end();
`;

  /** Runs in the sandbox, as a command of the agent's would. 502 got through, 403 did not. */
  function requestFrom(agentId: string, host: string) {
    const probe = path.join(repo, "..", "probe.mjs");
    writeFileSync(probe, PROBE);
    const child = spawnProcess(process.execPath, [probe, `http://${host}/`], {
      agentNetwork: true,
      env: { PATH: process.env.PATH, GANGER_AGENT_ID: agentId },
      cwd: dir,
    });
    let output = "";
    child.stdout?.on("data", (chunk) => (output += chunk));
    const answer = new Promise<string>((resolve) => child.on("close", () => resolve(output)));
    return { child, answer };
  }

  test("is answered while the agent waits, and after it went on", async () => {
    const job = await startJob("Fetch", (turn) => turn.hold());
    await reaches(job.id, "working");
    const held = requestFrom(job.id, "once.test");
    await vi.waitFor(() => expect(phone.job(job.id)?.network?.host).toBe("once.test"), WAIT);
    const { requestId, holdUntil } = phone.job(job.id)!.network!;
    const left = Date.parse(holdUntil!) - Date.now();
    expect(left).toBeGreaterThan(30_000);
    expect(left).toBeLessThanOrEqual(60_000);
    await vi.waitFor(
      () => expect(alertsFor(job.id)).toMatchObject([{ kind: "network", host: "once.test" }]),
      WAIT,
    );
    const answer = { id: job.id, requestId, answer: "once" };
    expect(await phone.codeOf("network.answer", { ...answer, answer: "maybe" })).toBe("failed");
    await phone.ask("network.answer", answer);
    expect(await held.answer).toBe("502");
    expect(await phone.codeOf("network.answer", answer)).toBe("conflict");
    await vi.waitFor(() => expect(alertsFor(job.id)).toEqual([]), WAIT);

    // The command gives up before anyone answers. The answer then counts for its next try.
    for (const [host, given, code] of [
      ["late.test", "once", "502"],
      ["no.test", "deny", "403"],
    ] as const) {
      const gone = requestFrom(job.id, host);
      await vi.waitFor(() => expect(phone.job(job.id)?.network?.host).toBe(host), WAIT);
      gone.child.kill("SIGKILL");
      await vi.waitFor(() => expect(phone.job(job.id)?.network?.holdUntil).toBeNull(), WAIT);
      const late = phone.job(job.id)!.network!.requestId;
      await phone.ask("network.answer", { id: job.id, requestId: late, answer: given });
      expect(await requestFrom(job.id, host).answer).toBe(code);
    }

    const denied = requestFrom(job.id, "never.test");
    await vi.waitFor(() => expect(phone.job(job.id)?.network?.host).toBe("never.test"), WAIT);
    const never = phone.job(job.id)!.network!.requestId;
    await phone.ask("network.answer", { id: job.id, requestId: never, answer: "deny" });
    expect(await denied.answer).toBe("403");

    const always = requestFrom(job.id, "always.test");
    await vi.waitFor(() => expect(phone.job(job.id)?.network?.host).toBe("always.test"), WAIT);
    const kept = phone.job(job.id)!.network!.requestId;
    await phone.ask("network.answer", { id: job.id, requestId: kept, answer: "always" });
    expect(await always.answer).toBe("502");
    const allowed = (await client.getEgress()).allowed.map((entry) => entry.host);
    expect(allowed).toContain("always.test");
    expect(allowed).not.toContain("late.test");
    await phone.ask("job.stop", { id: job.id });
  }, 90_000);
});

describe("a preview", () => {
  async function get(job: string, port: number): Promise<string> {
    const socket = await link.openFrom("phone", "desk", { kind: "preview", job, port });
    let output = "";
    socket.on("data", (data) => (output += data));
    socket.write("GET / HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n\r\n");
    await new Promise((resolve) => {
      socket.once("close", resolve);
      socket.once("end", resolve);
    });
    socket.destroy();
    return output;
  }

  test("reaches the port the job's own server is on, and no other", async () => {
    const server = path.join(dir, "server.mjs");
    writeFileSync(
      server,
      `import http from "node:http";
const app = http.createServer((_, res) => res.end("the page"));
app.listen(0, "127.0.0.1", () => console.log(app.address().port));
`,
    );
    const serve = async (cwd: string) => {
      const child = spawnProcess(process.execPath, [server], { cwd });
      const port = await new Promise<number>((resolve) =>
        child.stdout?.once("data", (data) => resolve(Number(String(data)))),
      );
      return { child, port };
    };
    const strangers = http.createServer((_, response) => response.end("a secret"));
    await new Promise<void>((resolve) => strangers.listen(0, "127.0.0.1", resolve));
    const strangerPort = (strangers.address() as net.AddressInfo).port;
    let port = 0;
    let child: ReturnType<typeof spawnProcess> | null = null;
    const dev = (turn: Parameters<TurnScript>[0], on: number, callId: string) =>
      turn.item({
        type: "tool_call",
        callId,
        name: "Bash",
        status: "completed",
        error: null,
        detail: {
          type: "shell",
          command: "npm run dev",
          output: `Local: http://localhost:${on}/`,
          exitCode: null,
        },
      });
    const job = await startJob("Serve", async (turn) => {
      ({ child, port } = await serve(turn.cwd));
      dev(turn, port, "1");
    });
    const liar = await startJob("Lie", (turn) => dev(turn, strangerPort, "2"));
    await reaches(job.id, "review");
    await reaches(liar.id, "review");

    expect(await phone.ask("job.open", { id: job.id })).toMatchObject({
      preview: { port, url: `http://localhost:${port}/` },
    });
    expect(await get(job.id, port)).toContain("the page");
    expect(await get(job.id, strangerPort)).toBe("");
    expect(await get(job.id, daemon.port)).toBe("");
    expect(await get(liar.id, strangerPort)).toBe("");
    expect(await get("nobody", port)).toBe("");
    expect(await phone.ask("job.open", { id: liar.id })).toMatchObject({ preview: null });

    child!.kill();
    await vi.waitFor(async () => expect(await get(job.id, port)).toBe(""), WAIT);
    strangers.close();
  }, 60_000);

  test.skipIf(!sandbox.enforced)(
    "loads the service Preview runs in the sandbox",
    async () => {
      const job = await startJob("Show", (turn) => turn.say("Ready."));
      await reaches(job.id, "review");
      writeFileSync(
        path.join(job.cwd, "app.mjs"),
        `import http from "node:http";
http.createServer((_, res) => res.end("x".repeat(500000) + "the end")).listen(process.env.GANGER_PORT);
`,
      );
      writeFileSync(
        path.join(job.cwd, "ganger.json"),
        JSON.stringify({
          scripts: { app: { type: "service", command: `"${process.execPath}" app.mjs` } },
        }),
      );
      const workspaceId = (await client.fetchAgent(job.id))!.agent.workspaceId!;
      await client.startWorkspaceScript(workspaceId, "app");
      const { scripts: running } = await client.listWorkspaceScripts(workspaceId);
      const port = running![0]!.port!;

      await vi.waitFor(async () => expect(await get(job.id, port)).toContain("the end"), WAIT);
      expect(await phone.ask("job.open", { id: job.id })).toMatchObject({
        preview: { port, url: `http://localhost:${port}/` },
      });
      await client.stopWorkspaceScript(workspaceId, "app");
      await vi.waitFor(async () => expect(await get(job.id, port)).toBe(""), WAIT);
    },
    60_000,
  );
});

describe("new jobs from the phone", () => {
  const PLAN = JSON.stringify({
    title: "Reminders",
    jobs: [
      { title: "Store the times", description: "In a table." },
      { title: "Send them", description: "By mail.", after: [1] },
    ],
  });

  test("one job starts now, and one while new jobs are paused waits", async () => {
    scripts.set("Tidy the footer", (turn) => turn.hold());
    const { project } = phone.snapshot!;
    const input = { text: "Tidy the footer", project, agent: "claude", split: false };
    expect(await phone.codeOf("jobs.new", { ...input, agent: "nobody" })).toBe("not_found");
    expect(await phone.codeOf("jobs.new", { ...input, project: "nowhere" })).toBe("not_found");
    const { id } = await phone.ask<{ id: string }>("jobs.new", input);
    expect(await reaches(id, "working")).toMatchObject({ title: "Tidy the footer", part: null });

    await phone.ask("jobs.pause", { paused: true });
    await vi.waitFor(() => expect(phone.snapshot?.paused).toBe(true), WAIT);
    const later = await phone.ask<{ id: string }>("jobs.new", input);
    await reaches(later.id, "up_next");
    expect(await phone.ask("job.open", { id: later.id })).toMatchObject({ canMessage: false });
    expect(await phone.codeOf("job.message", { id: later.id, text: "Hi" })).toBe("conflict");
    await phone.ask("job.remove", { id: later.id });
    await vi.waitFor(() => expect(phone.job(later.id)).toBeUndefined(), WAIT);
    await phone.ask("jobs.pause", { paused: false });
    await phone.ask("job.stop", { id });
  }, 60_000);

  test("a plan waits for the user's word, over a dropped link, and starts once", async () => {
    const plan = gate();
    scripts.set("Split this goal", async (turn) => {
      await plan.passed;
      turn.say(PLAN);
    });
    scripts.set("Store the times", (turn) => turn.hold());
    const { project } = phone.snapshot!;
    const input = { text: "Remind people", project, agent: "claude", split: true };
    const { planId } = await phone.ask<{ planId: string }>("jobs.new", input);
    expect(await phone.codeOf("plan.start", { planId })).toBe("conflict");
    await vi.waitFor(() => expect(isPrompted("Remind people")).toBe(true), WAIT);
    phone.close();
    plan.open();
    await new Promise((resolve) => setTimeout(resolve, 1000));
    phone = await FakePhone.open(link);
    await vi.waitFor(() => expect(phone.named("plan")).toHaveLength(1), WAIT);
    expect(phone.named("plan")[0]).toEqual({
      planId,
      error: null,
      title: "Reminders",
      jobs: [
        { title: "Store the times", description: "In a table.", after: [] },
        { title: "Send them", description: "By mail.", after: [1] },
      ],
    });
    await Promise.all([phone.ask("plan.start", { planId }), phone.ask("plan.start", { planId })]);
    const find = (title: string) =>
      [...phone.snapshot!.active, ...phone.snapshot!.upNext].filter((job) => job.title === title);
    await vi.waitFor(() => expect(find("Store the times")[0]?.state).toBe("working"), WAIT);
    expect(find("Send them")).toMatchObject([
      { state: "up_next", part: { index: 2, total: 2 }, waitsFor: [1] },
    ]);
    expect(find("Store the times")).toHaveLength(1);

    // Jobs of the tests before this one may still be at work.
    const { working } = phone.snapshot!;
    expect(await phone.ask("jobs.stopAll")).toEqual({ stopped: working });
    await vi.waitFor(() => expect(find("Store the times")[0]?.state).toBe("stopped"), WAIT);
    expect(phone.snapshot).toMatchObject({ paused: true, working: 0 });
    await phone.ask("jobs.pause", { paused: false });
    for (const job of [...find("Send them"), ...find("Store the times")]) {
      await phone.ask("job.remove", { id: job.id });
    }

    const next = await phone.ask<{ planId: string }>("jobs.new", input);
    await phone.ask("plan.discard", { planId: next.planId });
    expect(await phone.codeOf("plan.discard", { planId: next.planId })).toBe("not_found");
  }, 90_000);

  test("the plan limits come in one shape", async () => {
    const { limits } = await phone.ask<{ limits: { percent: number }[] }>("limits.get");
    expect(Array.isArray(limits)).toBe(true);
    for (const limit of limits) expect(limit.percent).toBeGreaterThanOrEqual(0);
  }, 40_000);
});
