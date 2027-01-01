import { execFile } from "node:child_process";
import {
  link,
  lstat,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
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
  /** The system's extra ssh settings, copied so ssh accepts them inside the sandbox. */
  sshConfigDir?: string | null;
  proxyPort: number;
  proxySocket: string | null;
  /** The daemon's port on 127.0.0.1, which agents use for Ganger's tools. */
  daemonPort: number | null;
  daemonSocket: string | null;
  /** Ports on this PC agents may use, such as a local model server, reached through the proxy. */
  localPorts: number[];
  /** What agents may write, see and not see; absent in a file written before the rules existed. */
  filesystem?: SandboxFilesystem | null;
  /** The script that finds a job folder's git checkout and starts Bubblewrap with it writable. */
  launcherPath?: string;
}

export interface Launch {
  command: string;
  args: string[];
  env: Record<string, string | undefined>;
  /** Where the process starts; its git checkout is the one folder it may write. */
  cwd?: string;
}

/**
 * The filesystem as a sandboxed agent sees it. Everything is read-only except its job folder
 * (the checkout it starts in, with the repository's git data), `/tmp` and `writable`. `hidden`
 * paths show as empty, and `readOnly` puts a few paths inside them back, read-only.
 */
export interface SandboxFilesystem {
  writable: string[];
  hidden: Array<{ path: string; directory: boolean }>;
  readOnly: string[];
  /** For MCP servers on this PC: package caches they may fill, kept in a throwaway layer. */
  scratch: string[];
}

/** What agent programs keep in the home folder, plus package manager caches. */
const AGENT_WRITABLE_IN_HOME = [
  ".claude",
  ".claude.json",
  ".codex",
  ".gemini",
  ".grok",
  ".copilot",
  ".config/github-copilot",
  ".config/opencode",
  ".local/share/opencode",
  ".local/state/opencode",
  ".pi",
  ".omp",
  ".cache",
  ".npm",
  ".yarn",
  ".bun",
  ".deno",
  ".pnpm-store",
  ".local/share/pnpm",
  ".cargo/registry",
  ".cargo/git",
  "go/pkg",
  ".m2",
  ".gradle",
  ".nuget",
];

/** Keys, keyrings, browser profiles and cloud credentials: agents never see them. */
const HIDDEN_IN_HOME = [
  ".ssh",
  ".gnupg",
  ".local/share/wildos-link",
  ".local/share/keyrings",
  ".password-store",
  ".pki",
  ".git-credentials",
  ".netrc",
  ".aws",
  ".azure",
  ".config/gcloud",
  ".kube",
  ".docker",
  ".mozilla",
  ".config/google-chrome",
  ".config/chromium",
  ".config/BraveSoftware",
  ".config/microsoft-edge",
  ".config/vivaldi",
  ".config/opera",
  ".var/app/org.mozilla.firefox",
  ".var/app/com.google.Chrome",
  ".var/app/com.brave.Browser",
  ".var/app/org.chromium.Chromium",
  ".var/app/com.microsoft.Edge",
];

/** What git over SSH reads: which hosts are known and how to reach them, never the keys. */
const READ_ONLY_IN_HOME = [".ssh/known_hosts", ".ssh/config"];

/** Inside Ganger's own folder, which is hidden: the sockets and helpers agents run with. */
const READ_ONLY_IN_GANGER_HOME = ["runtime", "local-credential", "cli-client-id", "server-id"];
const WRITABLE_IN_GANGER_HOME = ["opencode-home"];

const MCP_SCRATCH_IN_HOME = [".npm", ".cache", ".bun", ".local/share/pnpm"];

type PathKind = "directory" | "file" | null;

async function pathKind(target: string): Promise<PathKind> {
  try {
    const info = await lstat(target);
    if (info.isDirectory()) return "directory";
    return info.isFile() ? "file" : null;
  } catch {
    return null;
  }
}

/**
 * The filesystem rules for this user. Only paths that exist are listed: Bubblewrap cannot make
 * a mount point inside a read-only folder.
 */
export async function planSandboxFilesystem(input: {
  home: string;
  gangerHome: string;
  kindOf?: (target: string) => Promise<PathKind>;
}): Promise<SandboxFilesystem> {
  const kindOf = input.kindOf ?? pathKind;
  const inHome = (relative: string) => path.join(input.home, relative);
  const inGanger = (relative: string) => path.join(input.gangerHome, relative);
  const existing = async (paths: string[]) => {
    const kinds = await Promise.all(paths.map(kindOf));
    return paths.flatMap((target, index) => {
      const kind = kinds[index];
      return kind ? [{ path: target, directory: kind === "directory" }] : [];
    });
  };
  const hidden = await existing([...HIDDEN_IN_HOME.map(inHome), input.gangerHome]);
  const readOnly = await existing([
    ...READ_ONLY_IN_HOME.map(inHome),
    ...READ_ONLY_IN_GANGER_HOME.map(inGanger),
  ]);
  const writable = await existing([
    ...AGENT_WRITABLE_IN_HOME.map(inHome),
    ...WRITABLE_IN_GANGER_HOME.map(inGanger),
  ]);
  const scratch = await existing(MCP_SCRATCH_IN_HOME.map(inHome));
  return {
    hidden,
    readOnly: readOnly.map((entry) => entry.path),
    writable: writable.map((entry) => entry.path),
    scratch: scratch.filter((entry) => entry.directory).map((entry) => entry.path),
  };
}

/**
 * Claude Code saves ~/.claude.json by writing a temporary file beside it and renaming it over
 * the old one, under a lock file beside it, so it needs to create files next to it. In the
 * sandbox the home folder is read-only, so the file moves into ~/.claude, which agents may
 * write, and ~/.claude.json becomes a link to it. Claude Code follows the link, inside the
 * sandbox and out, so its settings, sign-in and MCP servers stay the same everywhere.
 *
 * Done once, outside the sandbox. A hard link keeps the content under both names until the
 * link replaces the old name in one rename, so there is no moment without the file. Returns
 * whether ~/.claude.json now points into ~/.claude.
 */
export async function moveClaudeConfigIntoClaudeFolder(home: string): Promise<boolean> {
  const config = path.join(home, ".claude.json");
  const folder = path.join(home, ".claude");
  const moved = path.join(folder, ".claude.json");
  let info;
  try {
    info = await lstat(config);
  } catch {
    return false;
  }
  if (info.isSymbolicLink()) return true;
  if (!info.isFile()) return false;
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const existing = await lstat(moved).catch(() => null);
  if (existing && existing.ino !== info.ino) return false;
  if (!existing) await link(config, moved);
  const temporary = `${config}.ganger-link`;
  await rm(temporary, { force: true });
  await symlink(path.join(".claude", ".claude.json"), temporary);
  await rename(temporary, config);
  return true;
}

/**
 * Where the launcher mounts a job folder that has hidden paths inside it, such as the home
 * folder. Mounted last, like any other, it would cover them and show the agent the user's keys.
 */
const WIDE_FOLDER_MARK = "--ganger-wide-folder";

/** Bubblewrap arguments for the filesystem, before the job folder is added. */
export function filesystemArgs(filesystem: SandboxFilesystem): string[] {
  const args = [...SANDBOX_FILESYSTEM_BASE, "--bind", "/tmp", "/tmp", WIDE_FOLDER_MARK];
  for (const entry of filesystem.hidden) {
    if (entry.directory) args.push("--tmpfs", entry.path);
    else args.push("--ro-bind", "/dev/null", entry.path);
  }
  for (const target of filesystem.readOnly) args.push("--ro-bind", target, target);
  for (const target of filesystem.writable) args.push("--bind", target, target);
  return args;
}

const PROXY_VARIABLES = ["HTTPS_PROXY", "HTTP_PROXY", "ALL_PROXY"];
const NO_PROXY = "localhost,127.0.0.1,::1";

/**
 * Only the network is the sandbox's own. Processes stay in the user's process
 * view, so dev servers started elsewhere can be seen and stopped from inside.
 */
export const SANDBOX_BWRAP_ARGS = ["--die-with-parent", "--unshare-net"];

/** The whole filesystem read-only, with devices and the process view as they are. */
export const SANDBOX_FILESYSTEM_BASE = [
  "--ro-bind",
  "/",
  "/",
  "--dev-bind",
  "/dev",
  "/dev",
  "--bind",
  "/proc",
  "/proc",
];

/** A runtime file from before the filesystem rules: the filesystem stays the user's own. */
const SHARED_FILESYSTEM = ["--bind", "/", "/", "--dev-bind", "/dev", "/dev"];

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
      reason:
        "Blocking needs Linux. Here agents are only asked to use Ganger's list and stay in the job folder.",
    };
  }
  const bwrapPath = await (
    options.findBwrap ?? (() => findExecutableWithoutProbing("bwrap", { cwd: "/" }))
  )();
  if (!bwrapPath) {
    return {
      enforced: false,
      reason:
        "Bubblewrap (bwrap) is not installed, so agents are only asked to use Ganger's list and stay in the job folder.",
    };
  }
  const failure = await (options.tryRun ?? tryBwrap)(bwrapPath);
  if (failure) {
    return {
      enforced: false,
      reason: `This system does not let Bubblewrap make a sandbox (${failure}), so agents are only asked to use Ganger's list and stay in the job folder.`,
    };
  }
  return { enforced: true, bwrapPath };
}

function tryBwrap(bwrapPath: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      bwrapPath,
      [...SANDBOX_BWRAP_ARGS, ...SANDBOX_FILESYSTEM_BASE, "--", "/bin/sh", "-c", "exit 0"],
      { timeout: 10_000 },
      (error, _stdout, stderr) => {
        if (!error) resolve(null);
        else resolve((stderr || error.message).trim().split("\n")[0] ?? "it failed");
      },
    );
  });
}

function proxyUrl(runtime: AgentNetworkRuntime, credentials: string): string {
  return `http://${credentials}@127.0.0.1:${runtime.proxyPort}`;
}

function proxyCredentials(launch: Launch, options: AgentLaunchOptions): string {
  const agentTag = options.tag ?? (launch.env.GANGER_AGENT_ID || "agent");
  return `${encodeURIComponent(agentTag)}:${options.proofFor?.(agentTag) ?? "x"}`;
}

interface AgentLaunchOptions {
  tag?: string;
  /** What proves to the proxy that a request is this agent's. */
  proofFor?: (agentId: string) => string;
  /** A project's service: the one port this PC may reach in the sandbox. */
  service?: SandboxService;
}

/** Where the forwarder joins a service's port to this PC. See openServicePort. */
export interface SandboxService {
  port: number;
  directory: string;
  socket: string;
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
  options: AgentLaunchOptions = {},
): Launch {
  const credentials = proxyCredentials(launch, options);
  const url = proxyUrl(runtime, credentials);
  const authorization = Buffer.from(credentials).toString("base64");
  const env: Record<string, string | undefined> = { ...launch.env, NO_PROXY, no_proxy: NO_PROXY };
  for (const name of PROXY_VARIABLES) {
    env[name] = url;
    env[name.toLowerCase()] = url;
  }
  if (runtime.sshHelperPath) {
    env.GIT_SSH_COMMAND = gitSshCommand(runtime, authorization);
  }
  if (!runtime.bwrapPath || !runtime.proxySocket) return { ...launch, env };
  // uvx locks a folder beside the user's own uv tools, which is read-only here, even to run a
  // tool once. It gets one of its own: writable access there would let an agent change tools the
  // user runs outside the sandbox.
  if (runtime.filesystem && launch.env.HOME && !launch.env.UV_TOOL_DIR) {
    env.UV_TOOL_DIR = path.join(launch.env.HOME, ".cache", "ganger", "uv-tools");
  }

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
  const { service } = options;
  const spec: SandboxSpec = {
    forwards,
    ...(service ? { service: { port: service.port, socket: service.socket } } : {}),
  };
  // The shell starts the forwarder, waits until it listens, then becomes the
  // agent: the agent is Bubblewrap's own child, so it dies with the sandbox.
  const script = `${electronNode()}"$0" "$1" "$$" "$2" || exit 125; shift 2; exec "$@"`;
  const inside = [
    ...(runtime.sshConfigDir ? ["--ro-bind", runtime.sshConfigDir, SYSTEM_SSH_CONFIG_DIR] : []),
    ...(service ? ["--ro-bind", service.directory, service.directory] : []),
    "--",
    "/bin/sh",
    "-c",
    script,
    runtime.nodePath,
    runtime.entryPath,
    JSON.stringify(spec),
    launch.command,
    ...launch.args,
  ];
  if (!runtime.filesystem || !runtime.launcherPath) {
    return {
      command: runtime.bwrapPath,
      args: [...SANDBOX_BWRAP_ARGS, ...SHARED_FILESYSTEM, ...inside],
      env,
    };
  }
  // The launcher finds the job folder's checkout and git data, adds them writable, then runs
  // Bubblewrap; the agent's own process tree never sees the rest of the disk as writable.
  const folder = launch.env.GANGER_AGENT_CWD || launch.cwd || "";
  return {
    command: "/bin/sh",
    args: [
      runtime.launcherPath,
      runtime.bwrapPath,
      folder,
      ...SANDBOX_BWRAP_ARGS,
      ...filesystemArgs(runtime.filesystem),
      ...inside,
    ],
    env,
  };
}

function shellQuote(value: string): string {
  return `'${value.replaceAll("'", `'"'"'`)}'`;
}

/**
 * How an MCP server on this PC starts inside an agent's sandbox: in a sandbox of its own where
 * only the folder it starts in (the job's) is writable. `/tmp` and package caches are private and
 * thrown away when it stops. The network stays the agent's, already limited to the list.
 */
export function buildMcpServerLaunch(
  runtime: Pick<AgentNetworkRuntime, "bwrapPath" | "filesystem">,
  server: { command: string; args: string[] },
): { command: string; args: string[] } {
  if (!runtime.bwrapPath || !runtime.filesystem) return server;
  const fixed = [
    ...SANDBOX_FILESYSTEM_BASE,
    "--tmpfs",
    "/tmp",
    ...runtime.filesystem.scratch.flatMap((target) => ["--tmpfs", target]),
  ];
  // The folder is where the agent starts the server, so the shell reads it then.
  const command = [server.command, ...server.args].map(shellQuote).join(" ");
  const script = [
    'case "$PWD" in /|"$HOME") set -- ;; *) set -- --bind "$PWD" "$PWD" ;; esac',
    `exec ${shellQuote(runtime.bwrapPath)} --die-with-parent ${fixed.map(shellQuote).join(" ")} "$@" -- ${command}`,
  ].join("\n");
  return { command: "/bin/sh", args: ["-c", script] };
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
  service?: Pick<SandboxService, "port" | "socket">;
}

/**
 * Runs first inside the sandbox. Started with the agent's process id, it starts
 * a copy of itself in the background that opens the forwarded ports on
 * 127.0.0.1, returns once they listen, and the copy stops when the agent does.
 * For a service it also dials out to openServicePort while the service listens.
 */
export const SANDBOX_ENTRY_SOURCE = `import net from "node:net";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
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

function isListening(port) {
  const local = ":" + port.toString(16).toUpperCase().padStart(4, "0");
  return ["/proc/self/net/tcp", "/proc/self/net/tcp6"].some((table) => {
    try {
      return readFileSync(table, "utf8").split("\\n").some((line) => {
        const fields = line.trim().split(/\\s+/);
        return fields[3] === "0A" && fields[1].endsWith(local);
      });
    } catch {
      return false;
    }
  });
}

function join(one, other) {
  for (const [from, to] of [[one, other], [other, one]]) {
    from.on("error", () => to.destroy());
    from.once("close", () => {
      if (!from.readableEnded) to.destroy();
    });
    from.pipe(to);
  }
}

// Many dev servers listen on ::1 only, since that is what "localhost" may mean.
function dialService(port, onOpen, onFail, hosts = ["127.0.0.1", "::1"]) {
  const app = net.connect({ host: hosts[0], port, allowHalfOpen: true });
  const failed = () => (hosts.length > 1 ? dialService(port, onOpen, onFail, hosts.slice(1)) : onFail());
  app.once("error", failed);
  app.once("connect", () => {
    app.off("error", failed);
    onOpen(app);
  });
}

function openWayIn(service) {
  const data = net.connect({ path: service.socket, allowHalfOpen: true });
  data.once("error", () => data.destroy());
  data.once("connect", () => {
    data.write("D");
    dialService(service.port, (app) => join(data, app), () => data.destroy());
  });
}

function serveService(service) {
  let control = null;
  setInterval(() => {
    const listening = isListening(service.port);
    if (listening && !control) {
      const current = net.connect(service.socket);
      control = current;
      current.on("connect", () => current.write("L"));
      current.on("data", (chunk) => {
        for (let asked = 0; asked < chunk.length; asked++) openWayIn(service);
      });
      current.on("error", () => current.destroy());
      current.on("close", () => {
        if (control === current) control = null;
      });
    } else if (!listening && control) {
      control.destroy();
    }
  }, 250);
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
  if (spec.service) serveService(spec.service);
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

/**
 * Runs outside the sandbox, as the user: finds the git checkout the job folder belongs to and the
 * repository's git data, which a commit writes to, then starts Bubblewrap with both writable. The
 * repository's hooks and config stay read-only: they run outside any sandbox when you use git.
 * Arguments: bwrap path, job folder (may be empty), then Bubblewrap's arguments.
 */
export const SANDBOX_LAUNCHER_SOURCE = `bwrap=$1
folder=$2
shift 2
top=
common=
if [ -n "$folder" ] && [ -d "$folder" ]; then
  top=$(git -C "$folder" rev-parse --show-toplevel 2>/dev/null) || top=
  [ -n "$top" ] || top=$folder
  common=$(git -C "$folder" rev-parse --path-format=absolute --git-common-dir 2>/dev/null) || common=
fi
wide=0
if [ -n "$top" ]; then
  real_top=$(cd "$top" 2>/dev/null && pwd -P) || real_top=$top
  before=
  for arg in "$@"; do
    [ "$arg" != "--" ] || break
    case "$before" in
      --tmpfs | /dev/null)
        real=$(cd "$arg" 2>/dev/null && pwd -P) || real=$arg
        case "$real/" in "\${real_top%/}/"*) wide=1; break ;; esac
        ;;
    esac
    before=$arg
  done
fi
count=$#
index=0
placed=0
while [ "$index" -lt "$count" ]; do
  arg=$1
  shift
  index=$((index + 1))
  if [ "$placed" = 0 ] && [ "$arg" = "${WIDE_FOLDER_MARK}" ]; then
    if [ "$wide" = 1 ]; then set -- "$@" --bind "$top" "$top"; fi
    continue
  fi
  if [ "$placed" = 0 ] && [ "$arg" = "--" ]; then
    placed=1
    if [ -n "$top" ] && [ "$wide" = 0 ]; then set -- "$@" --bind "$top" "$top"; fi
    if [ -n "$common" ]; then
      set -- "$@" --bind "$common" "$common"
      for locked in "$common/hooks" "$common/config"; do
        if [ -e "$locked" ]; then set -- "$@" --ro-bind "$locked" "$locked"; fi
      done
    fi
  fi
  set -- "$@" "$arg"
done
exec "$bwrap" "$@"
`;

export async function writeSandboxLauncher(runtimeDir: string): Promise<string> {
  await mkdir(runtimeDir, { recursive: true });
  const launcherPath = path.join(runtimeDir, "sandbox-launch.sh");
  await writeFile(launcherPath, SANDBOX_LAUNCHER_SOURCE, { mode: 0o644 });
  return launcherPath;
}

export async function writeSshHelper(runtimeDir: string): Promise<string> {
  await mkdir(runtimeDir, { recursive: true });
  const helperPath = path.join(runtimeDir, "ssh-proxy.mjs");
  await writeFile(helperPath, SSH_HELPER_SOURCE, { mode: 0o644 });
  return helperPath;
}

const SYSTEM_SSH_CONFIG_DIR = "/etc/ssh/ssh_config.d";

/**
 * ssh only includes settings files owned by root or the user. Inside the sandbox root's files
 * show as nobody's, so ssh would stop at the first one and git over SSH would never connect. The
 * copies belong to the user. Returns null when the system has no such files.
 */
export async function copySystemSshConfig(
  runtimeDir: string,
  source = SYSTEM_SSH_CONFIG_DIR,
): Promise<string | null> {
  const names = await readdir(source).catch(() => []);
  const target = path.join(runtimeDir, "ssh_config.d");
  await rm(target, { recursive: true, force: true });
  if (names.length === 0) return null;
  await mkdir(target, { recursive: true });
  await Promise.all(
    names.map(async (name) => {
      const content = await readFile(path.join(source, name)).catch(() => null);
      if (content) await writeFile(path.join(target, name), content, { mode: 0o644 });
    }),
  );
  return target;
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
