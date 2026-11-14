import type { McpServerConfig } from "@ganger/protocol/agent-types";
import type { McpServerRole, UserMcpServer } from "@ganger/protocol/settings-pages";

/**
 * Labels the job side puts on its agents. A planner carries `ganger-planner`, a reviewer
 * `ganger-reviewer`; every other agent works on a job (or is the user's own session) and counts
 * as a worker.
 */
export const ROLE_LABELS: Record<Exclude<McpServerRole, "worker">, string> = {
  planner: "ganger-planner",
  reviewer: "ganger-reviewer",
};

export function agentRole(labels: Record<string, string> | undefined): McpServerRole {
  if (labels?.[ROLE_LABELS.planner]) return "planner";
  if (labels?.[ROLE_LABELS.reviewer]) return "reviewer";
  return "worker";
}

/** The servers an agent in this role gets, in the shape providers take. */
export function mcpServersForRole(
  servers: readonly UserMcpServer[],
  role: McpServerRole,
  /** Puts a server on this PC in its own sandbox, when this system has one. */
  sandbox: (server: { command: string; args: string[] }) => { command: string; args: string[] } = (
    server,
  ) => server,
): Record<string, McpServerConfig> {
  const result: Record<string, McpServerConfig> = {};
  for (const server of servers) {
    if (!server.enabled || !server.roles.includes(role)) continue;
    const transport = server.transport;
    if (transport.type === "stdio") {
      const launch = sandbox({ command: transport.command, args: transport.args });
      result[server.name] = {
        type: "stdio",
        command: launch.command,
        ...(launch.args.length > 0 ? { args: launch.args } : {}),
        ...(Object.keys(transport.env).length > 0 ? { env: transport.env } : {}),
      };
    } else {
      result[server.name] = {
        type: transport.type,
        url: transport.url,
        ...(Object.keys(transport.headers).length > 0 ? { headers: transport.headers } : {}),
      };
    }
  }
  return result;
}

/**
 * Online servers that are turned on, as addresses for the network list. A server on this PC
 * talks to its agent over stdin and stdout and needs no rule.
 */
export function onlineMcpServerAddresses(
  servers: readonly UserMcpServer[],
): Array<{ label: string; baseUrl: string }> {
  return servers.flatMap((server) =>
    server.enabled && server.transport.type !== "stdio"
      ? [{ label: `${server.name}, added with its MCP server`, baseUrl: server.transport.url }]
      : [],
  );
}
