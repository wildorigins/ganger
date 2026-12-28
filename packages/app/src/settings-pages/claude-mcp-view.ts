import type { ClaudeMcpServer, ClaudeMcpState } from "@ganger/protocol/claude-mcp";
import type { StatusTone } from "@/connections/page-parts";

export const CLAUDE_CONNECTORS_URL = "https://claude.ai/settings/connectors";

export type ClaudeMcpAction = "allow" | "open" | "sign_in";

export interface ClaudeMcpStatusView {
  tone: StatusTone;
  /** The key under `settingsPages.mcp.claude.status`. */
  label: string;
  action: ClaudeMcpAction | null;
}

/** What a server's row says about it, and the one thing the user can do there. */
export function claudeMcpStatus(server: ClaudeMcpServer): ClaudeMcpStatusView {
  if (server.signingIn) return { tone: "warning", label: "waiting", action: null };
  switch (server.status) {
    case "connected":
      return { tone: "success", label: server.command ? "running" : "connected", action: null };
    case "needs_sign_in":
      return server.origin === "claude_ai"
        ? { tone: "warning", label: "signInClaude", action: "open" }
        : { tone: "warning", label: "signIn", action: "sign_in" };
    case "needs_address":
      return { tone: "warning", label: "newAddress", action: "allow" };
    case "address_off":
      return { tone: "warning", label: "addressOff", action: "allow" };
    case "failed":
      return { tone: "danger", label: "failed", action: null };
    case "off":
      return { tone: "muted", label: "off", action: null };
    default:
      return { tone: "muted", label: "connecting", action: null };
  }
}

const ORIGIN_ORDER = ["claude_ai", "own", "project"];

/** claude.ai's first, then the user's own, then the project's, each as Claude Code lists them. */
export function sortByOrigin(servers: readonly ClaudeMcpServer[]): ClaudeMcpServer[] {
  return servers.toSorted(
    (a, b) => ORIGIN_ORDER.indexOf(a.origin) - ORIGIN_ORDER.indexOf(b.origin),
  );
}

/** A server is still starting or waiting for the browser, so the answer will change by itself. */
export function isSettling(state: ClaudeMcpState | undefined): boolean {
  return (
    state?.servers.some((server) => server.status === "connecting" || server.signingIn) ?? false
  );
}

export function folderName(folder: string): string {
  return folder.split(/[\\/]/).findLast((part) => part.length > 0) ?? folder;
}
