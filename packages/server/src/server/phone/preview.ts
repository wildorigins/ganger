import { readdir, readFile, readlink } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import type { DaemonClient } from "@ganger/client/internal/daemon-client";
import { isDevServerCommand, readServerPort } from "@ganger/protocol/job-activity";
import { pickPreviewScript, previewScriptName } from "@ganger/protocol/job-preview";
import type { AgentTimelineItem } from "../agent/agent-sdk-types.js";
import type { BoardEntry } from "../jobs/job-board.js";

const CONNECT_MS = 5000;
const LISTENING = "0A";

export interface PreviewDeps {
  client: () => Promise<DaemonClient>;
  timeline: (agentId: string) => readonly AgentTimelineItem[];
  /** Ports of the daemon itself, which no page may reach. */
  ownPorts: () => readonly number[];
  isServedFrom?: (port: number, folder: string) => Promise<boolean>;
}

/** The port the job's own app answers on at this moment, or null when it has none. */
export async function previewPort(entry: BoardEntry, deps: PreviewDeps): Promise<number | null> {
  const port = (await scriptPort(entry, deps)) ?? (await chatPort(entry, deps));
  return port !== null && !deps.ownPorts().includes(port) ? port : null;
}

/** The service Preview runs for the job, on a port Ganger gave it. */
async function scriptPort(entry: BoardEntry, deps: PreviewDeps): Promise<number | null> {
  const { workspaceId, cwd } = entry.agent;
  if (!workspaceId) return null;
  const client = await deps.client();
  const { scripts } = await client.listWorkspaceScripts(workspaceId);
  if (!scripts?.some((script) => script.lifecycle === "running")) return null;
  const config = await client.readProjectConfig(cwd);
  const script = pickPreviewScript(scripts, previewScriptName(config.ok ? config.config : null));
  return script?.lifecycle === "running" ? script.port : null;
}

/**
 * A dev server the agent started itself. Its chat only says a number, which on this PC may be
 * anyone's port by now, so whoever listens there must be running in the job's folder.
 */
async function chatPort(entry: BoardEntry, deps: PreviewDeps): Promise<number | null> {
  const port = deps.timeline(entry.id).reduce<number | null>((found, item) => {
    if (item.type !== "tool_call" || item.detail.type !== "shell") return found;
    const { command, output } = item.detail;
    return isDevServerCommand(command) ? (readServerPort(command, output) ?? found) : found;
  }, null);
  if (port === null) return null;
  const isServedFrom = deps.isServedFrom ?? isServedFromFolder;
  return (await isServedFrom(port, entry.agent.cwd)) ? port : null;
}

/** Whether every process listening on a local port runs in the folder. Only Linux can say. */
export async function isServedFromFolder(port: number, folder: string): Promise<boolean> {
  const inodes = new Set<string>();
  for (const table of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    const text = await readFile(table, "utf8").catch(() => "");
    for (const line of text.split("\n").slice(1)) {
      const fields = line.trim().split(/\s+/);
      const local = Number.parseInt(fields[1]?.split(":").at(-1) ?? "", 16);
      if (local === port && fields[3] === LISTENING && fields[9]) inodes.add(fields[9]);
    }
  }
  if (inodes.size === 0) return false;
  const pids = (await readdir("/proc").catch(() => [])).filter((name) => /^\d+$/.test(name));
  const owners = await Promise.all(pids.map((pid) => ownedSockets(pid, inodes)));
  const found = new Set(owners.flat());
  if (found.size < inodes.size) return false;
  const holders = pids.filter((_, index) => owners[index]!.length > 0);
  const folders = await Promise.all(
    holders.map((pid) => readlink(`/proc/${pid}/cwd`).catch(() => "/")),
  );
  return folders.every((cwd) => isInside(cwd, folder));
}

async function ownedSockets(pid: string, inodes: ReadonlySet<string>): Promise<string[]> {
  const fds = await readdir(`/proc/${pid}/fd`).catch(() => []);
  const links = await Promise.all(
    fds.map((fd) => readlink(`/proc/${pid}/fd/${fd}`).catch(() => "")),
  );
  return links.flatMap((link) => {
    const inode = /^socket:\[(\d+)\]$/.exec(link)?.[1];
    return inode && inodes.has(inode) ? [inode] : [];
  });
}

function isInside(folder: string, parent: string): boolean {
  const relative = path.relative(parent, folder);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

/** Joins a phone's connection to the port. Each side may finish before the other. */
export async function joinPreview(phone: net.Socket, port: number): Promise<void> {
  // Many dev servers listen on ::1 only, since that is what "localhost" may mean.
  const page = await dial("127.0.0.1", port).catch(() => dial("::1", port));
  if (phone.destroyed) {
    page.destroy();
    return;
  }
  for (const [one, other] of [
    [phone, page],
    [page, phone],
  ] as const) {
    one.on("error", () => other.destroy());
    one.once("close", () => {
      if (!one.readableEnded) other.destroy();
    });
    one.pipe(other);
  }
}

function dial(host: string, port: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host, port, allowHalfOpen: true });
    const timer = setTimeout(() => socket.destroy(new Error("No answer in time")), CONNECT_MS);
    socket.once("connect", () => {
      clearTimeout(timer);
      socket.off("error", reject);
      resolve(socket);
    });
    socket.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
}
