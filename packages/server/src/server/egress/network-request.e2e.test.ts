import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { DaemonClient } from "@ganger/client/internal/daemon-client";
import { createHostClient } from "@ganger/client/node";
import { networkRequestHost } from "@ganger/protocol/network-request";
import { afterAll, beforeAll, describe, expect, test } from "vitest";

import { spawnProcess } from "../../utils/spawn.js";
import { createTestGangerDaemon, type TestGangerDaemon } from "../test-utils/ganger-daemon.js";
import { detectSandbox } from "./sandbox.js";

const sandbox = await detectSandbox();

/** Names under .test never resolve: 502 means the proxy let the request through, 403 not. */
const PROBE = `import http from "node:http";
const proxy = new URL(process.env.HTTP_PROXY);
const credentials = decodeURIComponent(proxy.username) + ":" + proxy.password;
const req = http.request({
  host: proxy.hostname,
  port: proxy.port,
  path: process.argv[2],
  headers: { "proxy-authorization": "Basic " + Buffer.from(credentials).toString("base64") },
}, (res) => { res.resume(); process.stdout.write(String(res.statusCode)); });
req.end();
`;

describe.skipIf(!sandbox.enforced)("an agent that asks for an address off the list", () => {
  let dir = "";
  let daemon: TestGangerDaemon;
  let user: DaemonClient;
  let agent: DaemonClient;
  let agentId = "";

  beforeAll(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "ganger-ask-"));
    await writeFile(path.join(dir, "probe.mjs"), PROBE);
    daemon = await createTestGangerDaemon();
    const connect = async (target: string) => {
      const client = createHostClient(target, {
        clientId: crypto.randomUUID(),
        reconnect: { enabled: false },
      });
      await client.connect();
      return client;
    };
    user = await connect(`127.0.0.1:${daemon.port}`);
    agent = await connect(`unix://${path.join(daemon.gangerHome, "runtime/daemon-agents.sock")}`);
    agentId = (await user.createAgent({ provider: "claude", cwd: dir })).id;
  }, 60_000);

  afterAll(async () => {
    await agent?.close();
    await user?.close();
    await daemon?.close();
    await rm(dir, { recursive: true, force: true });
  });

  /** Runs in the sandbox, as a command of the agent's would. */
  function requestFrom(host: string): Promise<string> {
    return new Promise((resolve, reject) => {
      const child = spawnProcess(
        process.execPath,
        [path.join(dir, "probe.mjs"), `http://${host}/`],
        { agentNetwork: true, env: { PATH: process.env.PATH, GANGER_AGENT_ID: agentId }, cwd: dir },
      );
      let output = "";
      child.stdout?.on("data", (chunk) => (output += chunk));
      child.on("error", reject);
      child.on("close", () => resolve(output));
    });
  }

  const pending = async () => (await user.fetchAgent(agentId))?.agent.pendingPermissions ?? [];

  async function question(host: string): Promise<string> {
    let id = "";
    await expect
      .poll(async () => {
        id = (await pending()).find((request) => networkRequestHost(request) === host)?.id ?? "";
        return id;
      })
      .not.toBe("");
    return id;
  }

  test("waits for the user, and the agent can't answer for them", async () => {
    const held = requestFrom("once.test");
    const id = await question("once.test");

    const attempt = agent.respondToPermissionAndWait(
      agentId,
      id,
      { behavior: "allow", selectedActionId: "network_always" },
      1500,
    );
    await expect(attempt).rejects.toThrow();
    const widened = await agent
      .setEgressHost({ host: "once.test", enabled: true })
      .catch((error: unknown) => error);
    expect(widened).toBeInstanceOf(Error);
    expect(await question("once.test")).toBe(id);

    await user.respondToPermissionAndWait(agentId, id, {
      behavior: "allow",
      selectedActionId: "network_once",
    });
    expect(await held).toBe("502");
    expect(await requestFrom("once.test")).toBe("502");
    expect(await pending()).toEqual([]);
    const egress = await user.getEgress();
    expect(egress.allowed.map((entry) => entry.host)).not.toContain("once.test");
  });

  test("always allow puts it on the list", async () => {
    const held = requestFrom("always.test");
    await user.respondToPermissionAndWait(agentId, await question("always.test"), {
      behavior: "allow",
      selectedActionId: "network_always",
    });
    expect(await held).toBe("502");
    const egress = await user.getEgress();
    expect(egress.allowed.map((entry) => entry.host)).toContain("always.test");
  });

  test("no is not asked again, nor is an address the user turned off", async () => {
    const held = requestFrom("no.test");
    await user.respondToPermissionAndWait(agentId, await question("no.test"), {
      behavior: "deny",
      selectedActionId: "network_deny",
    });
    expect(await held).toBe("403");
    expect(await requestFrom("no.test")).toBe("403");
    await user.setEgressHost({ host: "always.test", enabled: false });
    expect(await requestFrom("always.test")).toBe("403");
    expect(await pending()).toEqual([]);
  });
});
