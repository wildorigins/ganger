import type { AgentPermissionRequest } from "./agent-types.js";

/**
 * An agent asked for an address that is not on the user's list. The daemon raises it as an
 * ordinary permission request with its own actions, so apps from before it existed show it with
 * their plain card. Only the user can answer it.
 */
const NETWORK_REQUEST_NAME = "ganger.network_access";

export const NETWORK_REQUEST_ACTION = {
  once: "network_once",
  always: "network_always",
  deny: "network_deny",
} as const;

export function buildNetworkRequest(input: {
  id: string;
  provider: string;
  host: string;
}): AgentPermissionRequest {
  return {
    id: input.id,
    provider: input.provider,
    name: NETWORK_REQUEST_NAME,
    kind: "other",
    title: `Allow access to ${input.host}?`,
    description: `${input.host} is not on your Network list.`,
    input: { host: input.host },
    actions: [
      {
        id: NETWORK_REQUEST_ACTION.once,
        label: "Allow once",
        behavior: "allow",
        variant: "primary",
      },
      {
        id: NETWORK_REQUEST_ACTION.always,
        label: "Always allow",
        behavior: "allow",
        variant: "secondary",
      },
      { id: NETWORK_REQUEST_ACTION.deny, label: "No", behavior: "deny", variant: "danger" },
    ],
  };
}

/** The address a request asks for, or null for every other kind of request. */
export function networkRequestHost(
  request: Pick<AgentPermissionRequest, "name" | "input">,
): string | null {
  if (request.name !== NETWORK_REQUEST_NAME) return null;
  const host = request.input?.host;
  return typeof host === "string" && host ? host : null;
}

/** The agent works on while one of these waits; any other request parks its turn. */
export function isNetworkRequest(request: Pick<AgentPermissionRequest, "name" | "input">): boolean {
  return networkRequestHost(request) !== null;
}
