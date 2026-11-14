import {
  MCP_SERVER_NAME_PATTERN,
  type McpServerRole,
  type UserMcpServer,
} from "@ganger/protocol/settings-pages";

export const ROLE_LABELS: Record<McpServerRole, string> = {
  planner: "settingsPages.mcp.roles.planner",
  worker: "settingsPages.mcp.roles.workers",
  reviewer: "settingsPages.mcp.roles.reviewer",
};

export type Where = "local" | "online";

/** Splits a command line into words, keeping quoted words whole. */
export function splitCommandLine(line: string): string[] {
  const words: string[] = [];
  const pattern = /"([^"]*)"|'([^']*)'|(\S+)/g;
  for (const match of line.matchAll(pattern)) words.push(match[1] ?? match[2] ?? match[3] ?? "");
  return words;
}

export function joinCommandLine(words: string[]): string {
  return words.map((word) => (/\s/.test(word) || word === "" ? `"${word}"` : word)).join(" ");
}

/** `KEY=value` or `Header: value` lines into pairs; blank lines are skipped. */
export function parsePairs(text: string, separator: "=" | ":"): Record<string, string> | null {
  const result: Record<string, string> = {};
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const at = line.indexOf(separator);
    if (at <= 0) return null;
    result[line.slice(0, at).trim()] = line.slice(at + 1).trim();
  }
  return result;
}

export function formatPairs(pairs: Record<string, string>, separator: "=" | ":"): string {
  return Object.entries(pairs)
    .map(([key, value]) => (separator === "=" ? `${key}=${value}` : `${key}: ${value}`))
    .join("\n");
}

export interface Draft {
  name: string;
  description: string;
  where: Where;
  command: string;
  extra: string;
  url: string;
  roles: McpServerRole[];
}

export function draftFrom(server: UserMcpServer | null): Draft {
  if (!server) {
    return {
      name: "",
      description: "",
      where: "local",
      command: "",
      extra: "",
      url: "",
      roles: ["worker"],
    };
  }
  const { transport } = server;
  return {
    name: server.name,
    description: server.description,
    where: transport.type === "stdio" ? "local" : "online",
    command:
      transport.type === "stdio" ? joinCommandLine([transport.command, ...transport.args]) : "",
    extra:
      transport.type === "stdio"
        ? formatPairs(transport.env, "=")
        : formatPairs(transport.headers, ":"),
    url: transport.type === "stdio" ? "" : transport.url,
    roles: server.roles,
  };
}

/** The server a draft describes, or why it cannot be saved yet. */
export function serverFromDraft(
  draft: Draft,
  existing: UserMcpServer | null,
): { server: UserMcpServer } | { problem: "name" | "command" | "url" | "pairs" } {
  const name = draft.name.trim();
  if (!MCP_SERVER_NAME_PATTERN.test(name) || name.toLowerCase() === "ganger") {
    return { problem: "name" };
  }
  const base = {
    name,
    description: draft.description.trim(),
    enabled: existing?.enabled ?? true,
    roles: draft.roles,
  };
  if (draft.where === "local") {
    const [command, ...args] = splitCommandLine(draft.command.trim());
    if (!command) return { problem: "command" };
    const env = parsePairs(draft.extra, "=");
    if (!env) return { problem: "pairs" };
    return { server: { ...base, transport: { type: "stdio", command, args, env } } };
  }
  let url: URL;
  try {
    url = new URL(draft.url.trim());
  } catch {
    return { problem: "url" };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return { problem: "url" };
  const headers = parsePairs(draft.extra, ":");
  if (!headers) return { problem: "pairs" };
  const keepsSse = existing?.transport.type === "sse";
  return {
    server: {
      ...base,
      transport: { type: keepsSse ? "sse" : "http", url: url.href, headers },
    },
  };
}
