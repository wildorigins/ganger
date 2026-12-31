import { buildNetworkRequest } from "@ganger/protocol/network-request";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, onTestFinished, test, vi } from "vitest";
import { createTestLogger } from "../../test-utils/test-logger.js";
import { AgentManager } from "./agent-manager.js";
import { MockLoadTestAgentClient } from "./providers/mock-load-test-agent.js";

const logger = createTestLogger();

async function runWithPolicy(answer: "allow" | "deny" | null) {
  const workdir = mkdtempSync(join(tmpdir(), "agent-manager-permission-policy-"));
  onTestFinished(() => rmSync(workdir, { recursive: true, force: true }));
  const attention = vi.fn();
  const manager = new AgentManager({
    clients: { mock: new MockLoadTestAgentClient(logger) },
    onAgentAttention: attention,
    logger,
  });
  const seen: string[] = [];
  manager.setPermissionPolicy((_agent, request) => {
    seen.push(request.detail?.type === "shell" ? request.detail.command : request.name);
    if (answer === "allow") return { behavior: "allow" };
    if (answer === "deny") return { behavior: "deny", message: "Not for this job" };
    return null;
  });
  const agent = await manager.createAgent({ provider: "mock", cwd: workdir }, undefined, {
    workspaceId: undefined,
  });
  onTestFinished(() => manager.closeAgent(agent.id));
  const run = manager.streamAgent(agent.id, "emit a synthetic command permission: npm test");
  const drained = (async () => {
    for await (const _event of run) {
      // Run the turn to its end.
    }
  })();
  return { manager, agentId: agent.id, seen, attention, drained };
}

test("a permission the policy answers never waits for the user", async () => {
  const { manager, agentId, seen, attention, drained } = await runWithPolicy("allow");
  await drained;
  expect(seen).toEqual(["npm test"]);
  expect(manager.getPendingPermissions(agentId)).toEqual([]);
  expect(attention).not.toHaveBeenCalledWith(expect.objectContaining({ reason: "permission" }));
  expect(await manager.getLastAssistantMessage(agentId)).toBe("Ran npm test");
});

test("a refusal from the policy reaches the agent", async () => {
  const { manager, agentId, drained } = await runWithPolicy("deny");
  await drained;
  expect(await manager.getLastAssistantMessage(agentId)).toBe("Did not run npm test");
});

test("a request the policy leaves alone waits for the user", async () => {
  const { manager, agentId } = await runWithPolicy(null);
  await vi.waitFor(() => expect(manager.getPendingPermissions(agentId)).toHaveLength(1));
  await manager.cancelAgentRun(agentId);
});

test("a create policy sets the new agent's mode before it starts", async () => {
  const workdir = mkdtempSync(join(tmpdir(), "agent-manager-create-policy-"));
  onTestFinished(() => rmSync(workdir, { recursive: true, force: true }));
  const manager = new AgentManager({
    clients: { mock: new MockLoadTestAgentClient(logger) },
    logger,
  });
  manager.setCreateConfigPolicy((config, options) =>
    options.labels?.job ? { ...config, modeId: "approval-test" } : null,
  );
  const job = await manager.createAgent({ provider: "mock", cwd: workdir }, undefined, {
    workspaceId: undefined,
    labels: { job: "1" },
  });
  const other = await manager.createAgent({ provider: "mock", cwd: workdir }, undefined, {
    workspaceId: undefined,
  });
  onTestFinished(() => manager.closeAgent(job.id));
  onTestFinished(() => manager.closeAgent(other.id));
  expect(manager.getAgent(job.id)?.currentModeId).toBe("approval-test");
  expect(manager.getAgent(other.id)?.currentModeId).not.toBe("approval-test");
});

test("only the user answers a question of the daemon's own, and the turn goes on meanwhile", async () => {
  const { manager, agentId, seen, attention, drained } = await runWithPolicy("allow");
  const answers: unknown[] = [];
  const raised = manager.askUser(
    agentId,
    (provider) => buildNetworkRequest({ id: "net-1", provider, host: "pypi.org" }),
    async (answer) => void answers.push(answer),
  );
  expect(raised).not.toBeNull();
  expect(manager.getPendingPermissions(agentId).map((request) => request.id)).toContain("net-1");
  expect(attention).toHaveBeenCalledWith(expect.objectContaining({ reason: "permission" }));
  await drained;
  expect(seen).toEqual(["npm test"]);

  await expect(
    manager.respondToPermission(agentId, "net-1", { behavior: "allow" }),
  ).rejects.toThrow("Only the user can answer");
  await expect(
    manager.respondToPermission(agentId, "net-1", { behavior: "allow" }, { user: false }),
  ).rejects.toThrow("Only the user can answer");
  expect(answers).toEqual([]);

  await manager.respondToPermission(agentId, "net-1", { behavior: "allow" }, { user: true });
  expect(answers).toEqual([{ behavior: "allow" }]);
  expect(manager.getPendingPermissions(agentId)).toEqual([]);
});

test("a question of the daemon's own goes when the turn is stopped", async () => {
  const { manager, agentId } = await runWithPolicy(null);
  await vi.waitFor(() => expect(manager.getPendingPermissions(agentId)).toHaveLength(1));
  const answers: unknown[] = [];
  manager.askUser(
    agentId,
    (provider) => buildNetworkRequest({ id: "net-1", provider, host: "pypi.org" }),
    async (answer) => void answers.push(answer),
  );
  await manager.cancelAgentRun(agentId);
  expect(answers).toEqual(["dismissed"]);
  expect(manager.getPendingPermissions(agentId)).toEqual([]);
});
