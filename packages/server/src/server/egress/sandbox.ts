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
  /** Tunnels SSH through the proxy, for git over SSH. Empty on Windows. */
  sshHelperPath: string;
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

/**
 * Only the network is the sandbox's own. Processes stay in the user's process
 * view, so dev servers started elsewhere can be seen and stopped from inside.
 */
export const SANDBOX_BWRAP_ARGS = [
  "--die-with-parent",
  "--unshare-net",
  "--bind",
  "/",
  "/",
  "--dev-bind",
  "/dev",
  "/dev",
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
  const authorization = Buffer.from(`${encodeURIComponent(agentTag)}:x`).toString("base64");
  const env: Record<string, string | undefined> = { ...launch.env, NO_PROXY, no_proxy: NO_PROXY };
  for (const name of PROXY_VARIABLES) {
    env[name] = url;
    env[name.toLowerCase()] = url;
  }
  if (runtime.sshHelperPath) {
    env.GIT_SSH_COMMAND = gitSshCommand(runtime, authorization);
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
      authorization: `Basic ${authorization}`,
    });
  }
  const spec: SandboxSpec = { forwards };
  // The shell starts the forwarder, waits until it listens, then becomes the
  // agent: the agent is Bubblewrap's own child, so it dies with the sandbox.
  const script = `${electronNode()}"$0" "$1" "$$" "$2" || exit 125; shift 2; exec "$@"`;
  return {
    command: runtime.bwrapPath,
    args: [
      ...SANDBOX_BWRAP_ARGS,
      "--",
      "/bin/sh",
      "-c",
      script,
      runtime.nodePath,
      runtime.entryPath,
      JSON.stringify(spec),
      launch.command,
      ...launch.args,
    ],
    env,
  };
}

function electronNode(): string {
  return process.versions.electron ? "ELECTRON_RUN_AS_NODE=1 " : "";
}

/**
 * git's SSH command with a ProxyCommand through Ganger's proxy. The user's own
 * ~/.ssh/config and SSH_AUTH_SOCK still apply; only the way out changes.
 */
export function gitSshCommand(runtime: AgentNetworkRuntime, authorization: string): string {
  const proxyCommand = `${electronNode()}"${runtime.nodePath}" "${runtime.sshHelperPath}" ${runtime.proxyPort} ${authorization} %h %p`;
  return `ssh -o 'ProxyCommand=${proxyCommand}'`;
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
 * Runs first inside the sandbox. Started with the agent's process id, it starts
 * a copy of itself in the background that opens the forwarded ports on
 * 127.0.0.1, returns once they listen, and the copy stops when the agent does.
 */
export const SANDBOX_ENTRY_SOURCE = `import net from "node:net";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const [mode, ...rest] = process.argv.slice(2);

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

async function serve(agentPid, spec) {
  await Promise.all(
    spec.forwards.map(
      (forward) =>
        new Promise((resolve, reject) => {
          const server = net.createServer((client) => tunnel(client, forward));
          server.once("error", reject);
          server.listen(forward.port, "127.0.0.1", resolve);
        }),
    ),
  );
  process.stdout.write("ready\\n");
  setInterval(() => {
    try {
      process.kill(agentPid, 0);
    } catch {
      process.exit(0);
    }
  }, 1000);
}

if (mode === "--serve") {
  await serve(Number(rest[0]), JSON.parse(rest[1]));
} else {
  const child = spawn(process.execPath, [fileURLToPath(import.meta.url), "--serve", mode, rest[0]], {
    detached: true,
    stdio: ["ignore", "pipe", "ignore"],
  });
  child.stdout.on("data", (chunk) => {
    if (!String(chunk).includes("ready")) return;
    child.stdout.destroy();
    child.unref();
    process.exit(0);
  });
  child.on("exit", () => process.exit(1));
}
`;

/**
 * ssh's ProxyCommand: opens a CONNECT tunnel through Ganger's proxy to the
 * host and port ssh asks for, then joins it to ssh's stdin and stdout.
 */
export const SSH_HELPER_SOURCE = `import net from "node:net";

const [proxyPort, authorization, host, port] = process.argv.slice(2);
const target = host.includes(":") ? "[" + host + "]:" + port : host + ":" + port;
const socket = net.connect(Number(proxyPort), "127.0.0.1", () => {
  socket.write("CONNECT " + target + " HTTP/1.1\\r\\nHost: " + target + "\\r\\nProxy-Authorization: Basic " + authorization + "\\r\\n\\r\\n");
});
let buffered = Buffer.alloc(0);
const onData = (chunk) => {
  buffered = Buffer.concat([buffered, chunk]);
  const end = buffered.indexOf("\\r\\n\\r\\n");
  if (end < 0) return;
  socket.off("data", onData);
  if (!/^HTTP\\/1\\.[01] 200/.test(buffered.toString("latin1", 0, end))) {
    process.stderr.write("Ganger blocked " + host + ". To let agents reach it, allow it in Ganger under Network.\\n");
    process.exit(1);
  }
  const rest = buffered.subarray(end + 4);
  if (rest.length > 0) process.stdout.write(rest);
  socket.pipe(process.stdout);
  process.stdin.pipe(socket);
};
socket.on("data", onData);
socket.on("error", (error) => {
  process.stderr.write(error.message + "\\n");
  process.exit(1);
});
socket.on("close", () => process.exit(0));
`;

export async function writeSandboxEntry(runtimeDir: string): Promise<string> {
  await mkdir(runtimeDir, { recursive: true });
  const entryPath = path.join(runtimeDir, "sandbox-entry.mjs");
  await writeFile(entryPath, SANDBOX_ENTRY_SOURCE, { mode: 0o644 });
  return entryPath;
}

export async function writeSshHelper(runtimeDir: string): Promise<string> {
  await mkdir(runtimeDir, { recursive: true });
  const helperPath = path.join(runtimeDir, "ssh-proxy.mjs");
  await writeFile(helperPath, SSH_HELPER_SOURCE, { mode: 0o644 });
  return helperPath;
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
