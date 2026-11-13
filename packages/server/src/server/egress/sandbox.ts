import { execFile } from "node:child_process";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

import { findExecutableWithoutProbing } from "../../executable-resolution/executable-resolution.js";

export type SandboxStatus =
  | { enforced: true; bwrapPath: string }
  | { enforced: false; reason: string };

export interface AgentNetworkRuntime {
  /** Set when agents run in a sandbox with no network but the forwarded ports. */
  bwrapPath: string | null;
  nodePath: string;
  entryPath: string;
  proxyPort: number;
  proxySocket: string | null;
  /** The daemon's port on 127.0.0.1, which agents use for Ganger's tools. */
  daemonPort: number | null;
  daemonSocket: string | null;
  /** Ports on this PC agents may use, such as a local model server, reached through the proxy. */
  localPorts: number[];
}

export interface Launch {
  command: string;
  args: string[];
  env: Record<string, string | undefined>;
}

const PROXY_VARIABLES = ["HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY"];
const NO_PROXY = "localhost,127.0.0.1,::1";

export const SANDBOX_BWRAP_ARGS = [
  "--die-with-parent",
  "--unshare-net",
  "--unshare-pid",
  "--bind",
  "/",
  "/",
  "--dev-bind",
  "/dev",
  "/dev",
  "--proc",
  "/proc",
];

/**
 * Whether agents can be shut off from the network here. Needs Linux, bubblewrap
 * and unprivileged user namespaces; the check runs bubblewrap once for real.
 */
export async function detectSandbox(
  options: {
    platform?: NodeJS.Platform;
    findBwrap?: () => Promise<string | null>;
    tryRun?: (bwrapPath: string) => Promise<string | null>;
  } = {},
): Promise<SandboxStatus> {
  const platform = options.platform ?? process.platform;
  if (platform !== "linux") {
    return {
      enforced: false,
      reason: "Blocking needs Linux. Here agents are only asked to use Ganger's list.",
    };
  }
  const bwrapPath = await (
    options.findBwrap ?? (() => findExecutableWithoutProbing("bwrap", { cwd: "/" }))
  )();
  if (!bwrapPath) {
    return {
      enforced: false,
      reason: "Bubblewrap (bwrap) is not installed, so agents are only asked to use Ganger's list.",
    };
  }
  const failure = await (options.tryRun ?? tryBwrap)(bwrapPath);
  if (failure) {
    return {
      enforced: false,
      reason: `This system does not let Bubblewrap make a sandbox (${failure}), so agents are only asked to use Ganger's list.`,
    };
  }
  return { enforced: true, bwrapPath };
}

function tryBwrap(bwrapPath: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      bwrapPath,
      [...SANDBOX_BWRAP_ARGS, "--", "/bin/sh", "-c", "exit 0"],
      { timeout: 10_000 },
      (error, _stdout, stderr) => {
        if (!error) resolve(null);
        else resolve((stderr || error.message).trim().split("\n")[0] ?? "it failed");
      },
    );
  });
}

function proxyUrl(runtime: AgentNetworkRuntime, agentTag: string): string {
  return `http://${encodeURIComponent(agentTag)}:x@127.0.0.1:${runtime.proxyPort}`;
}

/**
 * How to start an agent so its traffic goes through Ganger's proxy. With a
 * sandbox the process has its own empty network; a small forwarder inside it
 * maps the proxy's port, the daemon's port and local model ports on 127.0.0.1
 * to Unix sockets, which reach outside because the filesystem is shared.
 * Without one, the proxy variables are only a request the program may ignore.
 */
export function buildAgentLaunch(
  runtime: AgentNetworkRuntime,
  launch: Launch,
  tag?: string,
): Launch {
  const agentTag = tag ?? (launch.env.GANGER_AGENT_ID || "agent");
  const url = proxyUrl(runtime, agentTag);
  const env: Record<string, string | undefined> = { ...launch.env, NO_PROXY, no_proxy: NO_PROXY };
  for (const name of PROXY_VARIABLES) {
    env[name] = url;
    env[name.toLowerCase()] = url;
  }
  if (!runtime.bwrapPath || !runtime.proxySocket) return { ...launch, env };

  const forwards: SandboxForward[] = [{ port: runtime.proxyPort, socket: runtime.proxySocket }];
  if (runtime.daemonPort && runtime.daemonSocket) {
    forwards.push({ port: runtime.daemonPort, socket: runtime.daemonSocket });
  }
  for (const port of runtime.localPorts) {
    if (forwards.some((forward) => forward.port === port)) continue;
    forwards.push({
      port,
      socket: runtime.proxySocket,
      connect: `127.0.0.1:${port}`,
      authorization: `Basic ${Buffer.from(`${encodeURIComponent(agentTag)}:x`).toString("base64")}`,
    });
  }
  const spec: SandboxSpec = { forwards };
  return {
    command: runtime.bwrapPath,
    args: [
      ...SANDBOX_BWRAP_ARGS,
      "--",
      runtime.nodePath,
      runtime.entryPath,
      JSON.stringify(spec),
      launch.command,
      ...launch.args,
    ],
    env: process.versions.electron ? { ...env, ELECTRON_RUN_AS_NODE: "1" } : env,
  };
}

export interface SandboxForward {
  port: number;
  socket: string;
  /** Tunnel through the proxy to this address instead of piping the socket directly. */
  connect?: string;
  authorization?: string;
}

interface SandboxSpec {
  forwards: SandboxForward[];
}

/**
 * Runs first inside the sandbox: opens the forwarded ports on 127.0.0.1, then
 * starts the agent and passes on its exit code and stop signals.
 */
export const SANDBOX_ENTRY_SOURCE = `import net from "node:net";
import { constants } from "node:os";
import { spawn } from "node:child_process";

const [specJson, command, ...args] = process.argv.slice(2);
const spec = JSON.parse(specJson);

function tunnel(client, forward) {
  const upstream = net.connect(forward.socket);
  client.on("error", () => upstream.destroy());
  upstream.on("error", () => client.destroy());
  client.on("close", () => upstream.destroy());
  upstream.on("close", () => client.destroy());
  if (!forward.connect) {
    client.pipe(upstream);
    upstream.pipe(client);
    return;
  }
  client.pause();
  let buffered = Buffer.alloc(0);
  const onData = (chunk) => {
    buffered = Buffer.concat([buffered, chunk]);
    const end = buffered.indexOf("\\r\\n\\r\\n");
    if (end < 0) return;
    upstream.off("data", onData);
    if (!/^HTTP\\/1\\.[01] 200/.test(buffered.toString("latin1", 0, end))) {
      client.destroy();
      upstream.destroy();
      return;
    }
    const rest = buffered.subarray(end + 4);
    if (rest.length > 0) client.write(rest);
    upstream.pipe(client);
    client.pipe(upstream);
    client.resume();
  };
  upstream.on("data", onData);
  upstream.once("connect", () => {
    const auth = forward.authorization ? "Proxy-Authorization: " + forward.authorization + "\\r\\n" : "";
    upstream.write("CONNECT " + forward.connect + " HTTP/1.1\\r\\nHost: " + forward.connect + "\\r\\n" + auth + "\\r\\n");
  });
}

await Promise.all(
  spec.forwards.map(
    (forward) =>
      new Promise((resolve, reject) => {
        const server = net.createServer((client) => tunnel(client, forward));
        server.once("error", reject);
        server.listen(forward.port, "127.0.0.1", () => {
          server.unref();
          resolve();
        });
      }),
  ),
);

delete process.env.ELECTRON_RUN_AS_NODE;
const child = spawn(command, args, { stdio: "inherit" });
for (const signal of ["SIGTERM", "SIGINT", "SIGHUP", "SIGQUIT", "SIGUSR1", "SIGUSR2"]) {
  process.on(signal, () => child.kill(signal));
}
child.on("error", (error) => {
  process.stderr.write(String(error.message) + "\\n");
  process.exit(127);
});
child.on("exit", (code, signal) => {
  process.exit(code ?? 128 + ((signal && constants.signals[signal]) || 1));
});
`;

export async function writeSandboxEntry(runtimeDir: string): Promise<string> {
  await mkdir(runtimeDir, { recursive: true });
  const entryPath = path.join(runtimeDir, "sandbox-entry.mjs");
  await writeFile(entryPath, SANDBOX_ENTRY_SOURCE, { mode: 0o644 });
  return entryPath;
}

/**
 * The running daemon's agent network settings, for the terminal worker, which
 * starts job terminals in its own process.
 */
export function agentNetworkRuntimeFile(gangerHome: string): string {
  return path.join(gangerHome, "runtime", "agent-network.json");
}

export async function writeAgentNetworkRuntime(
  gangerHome: string,
  runtime: AgentNetworkRuntime | null,
): Promise<void> {
  const file = agentNetworkRuntimeFile(gangerHome);
  if (!runtime) {
    await rm(file, { force: true });
    return;
  }
  await mkdir(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  await writeFile(temporary, JSON.stringify(runtime), { mode: 0o600 });
  await rename(temporary, file);
}

export async function readAgentNetworkRuntime(
  gangerHome: string,
): Promise<AgentNetworkRuntime | null> {
  try {
    return JSON.parse(
      await readFile(agentNetworkRuntimeFile(gangerHome), "utf8"),
    ) as AgentNetworkRuntime;
  } catch {
    return null;
  }
}
