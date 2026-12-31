import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import pino from "pino";
import { afterEach, beforeEach, describe, expect, test } from "vitest";
import type { AgentManagerEvent, AgentSubscriber } from "../agent/agent-manager.js";
import type { AgentTimelineRow } from "../agent/agent-timeline-store-types.js";
import { CHECKS_LABEL } from "@ganger/protocol/board";
import { CHECKS_RESULTS_LABEL } from "@ganger/protocol/job-review";
import { JobRecordStore } from "./job-records.js";
import { JobsService, type JobsServiceDeps } from "./jobs-service.js";

const logger = pino({ level: "silent" });

function rows(): AgentTimelineRow[] {
  const at = "2026-11-10T10:00:00.000Z";
  return [
    { seq: 1, timestamp: at, item: { type: "user_message", text: "Lazy-load the product images" } },
    { seq: 2, timestamp: at, item: { type: "assistant_message", text: "Done in " } },
    { seq: 3, timestamp: at, item: { type: "assistant_message", text: "ProductCard." } },
    {
      seq: 4,
      timestamp: at,
      item: {
        type: "tool_call",
        callId: "c1",
        name: "Edit",
        status: "completed",
        error: null,
        detail: { type: "edit", filePath: "src/ProductCard.tsx" },
      },
    },
  ];
}

describe("JobsService", () => {
  let home: string;
  let subscriber: AgentSubscriber | null;
  let labels: Record<string, string>;
  let archivedWorkspace: string | null;

  function makeService(overrides: Partial<JobsServiceDeps> = {}) {
    const agent = {
      id: "a1",
      cwd: home,
      workspaceId: "w1",
      labels: {},
      internal: false,
      pendingPermissions: new Map(),
      lastError: undefined,
    };
    return new JobsService({
      gangerHome: home,
      logger,
      agentManager: {
        subscribe: (callback: AgentSubscriber) => {
          subscriber = callback;
          return () => {
            subscriber = null;
          };
        },
        getAgent: (id: string) => (id === "a1" ? agent : null),
        getTimelineRows: async () => rows(),
        setLabels: async (_id: string, next: Record<string, string>) => {
          labels = { ...labels, ...next };
        },
      } as unknown as JobsServiceDeps["agentManager"],
      getWorkspace: async () => ({ kind: "worktree", baseBranch: "main" }),
      getAgentWorkspaceId: async () => archivedWorkspace,
      sendToAgent: async () => undefined,
      schedules: {
        create: async () => {
          throw new Error("unused");
        },
        update: async () => {
          throw new Error("unused");
        },
        delete: async () => undefined,
      },
      readChanges: async () => ({
        added: 40,
        removed: 9,
        files: ["src/ProductCard.tsx", "src/images.ts"],
        headSha: "head",
        baseRef: "base",
        repoRoot: home,
      }),
      isMerged: async () => true,
      ...overrides,
    });
  }

  function emit(event: AgentManagerEvent) {
    subscriber?.(event);
  }

  beforeEach(() => {
    home = mkdtempSync(path.join(tmpdir(), "jobs-service-"));
    subscriber = null;
    labels = {};
    archivedWorkspace = "w1";
  });
  afterEach(() => rmSync(home, { recursive: true, force: true }));

  test("records the chat, files, tokens and changes when a turn ends", async () => {
    const service = makeService();
    await service.start();
    emit({
      type: "agent_stream",
      agentId: "a1",
      event: {
        type: "turn_completed",
        provider: "claude",
        usage: { inputTokens: 60_000, outputTokens: 11_000 },
      },
    });
    await service.settled();
    const record = service.records.get("a1");
    expect(record?.chat).toEqual([
      { role: "user", text: "Lazy-load the product images" },
      { role: "assistant", text: "Done in ProductCard." },
    ]);
    expect(record?.files).toEqual(["src/ProductCard.tsx", "src/images.ts"]);
    expect(record?.tokens).toBe(71_000);
    expect(record?.changes).toEqual({ added: 40, removed: 9 });
    expect(record?.lastTurn).toBe("completed");
    await service.stop();
    expect(readdirSync(path.join(home, "jobs"))).toEqual(["a1.json"]);
    const reloaded = new JobRecordStore({ gangerHome: home, logger });
    await reloaded.load();
    expect(reloaded.get("a1")?.tokens).toBe(71_000);
  });

  test("settles the outcome from git when the job is archived", async () => {
    const service = makeService();
    await service.start();
    emit({
      type: "agent_stream",
      agentId: "a1",
      event: { type: "turn_completed", provider: "claude" },
    });
    await service.onAgentArchived("a1");
    expect(service.records.get("a1")?.outcome).toBe("merged");
    await service.stop();
  });

  test("a job whose work was not merged is not kept", async () => {
    const service = makeService({ isMerged: async () => false });
    await service.start();
    emit({
      type: "agent_stream",
      agentId: "a1",
      event: { type: "turn_completed", provider: "claude" },
    });
    await service.onAgentArchived("a1");
    expect(service.records.get("a1")?.outcome).toBe("not_kept");
    await service.stop();
  });

  test("runs the project's checks from ganger.json after a finished turn", async () => {
    writeFileSync(
      path.join(home, "ganger.json"),
      JSON.stringify({ jobs: { checks: [{ name: "Tests", command: "true", enabled: true }] } }),
    );
    const service = makeService();
    await service.start();
    emit({
      type: "agent_stream",
      agentId: "a1",
      event: { type: "turn_completed", provider: "claude" },
    });
    await service.settled();
    expect(labels[CHECKS_LABEL]).toBe("passed");
    await service.stop();
  });

  test("starts the reviewer only once the checks pass, after a failure went back to the agent", async () => {
    writeFileSync(
      path.join(home, "ganger.json"),
      JSON.stringify({ jobs: { checks: [{ name: "Tests", command: "npm test", enabled: true }] } }),
    );
    const order: string[] = [];
    let failing = true;
    const service = makeService({
      runCheck: async () => {
        order.push(failing ? "checks failed" : "checks passed");
        return failing ? { exitCode: 1, output: "1 failed" } : { exitCode: 0, output: "3 passed" };
      },
      sendToAgent: async () => {
        order.push("sent back to the agent");
      },
      onReadyForReview: (agentId) => order.push(`reviewer starts for ${agentId}`),
    });
    await service.start();
    const finish = () =>
      emit({
        type: "agent_stream",
        agentId: "a1",
        event: { type: "turn_completed", provider: "claude" },
      });
    finish();
    await service.settled();
    expect(order).toEqual(["checks failed", "sent back to the agent"]);
    expect(labels[CHECKS_LABEL]).toBe("fixing");
    failing = false;
    finish();
    await service.settled();
    expect(order).toEqual([
      "checks failed",
      "sent back to the agent",
      "checks passed",
      "reviewer starts for a1",
    ]);
    expect(labels[CHECKS_LABEL]).toBe("passed");
    expect(JSON.parse(labels[CHECKS_RESULTS_LABEL] ?? "[]")).toEqual([
      { name: "Tests", state: "passed", passed: 3 },
    ]);
    await service.stop();
  });

  test("a project without checks goes straight to its reviewer", async () => {
    const ready: string[] = [];
    const service = makeService({ onReadyForReview: (agentId) => ready.push(agentId) });
    await service.start();
    emit({
      type: "agent_stream",
      agentId: "a1",
      event: { type: "turn_completed", provider: "claude" },
    });
    await service.settled();
    expect(ready).toEqual(["a1"]);
    await service.stop();
  });
});
