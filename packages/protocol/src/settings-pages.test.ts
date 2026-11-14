import { expect, test } from "vitest";
import { DEFAULT_CLEANUP_SETTINGS, DEFAULT_JOB_DEFAULTS_SETTINGS } from "./settings-pages.js";

test("the wire validator accepts every kind of MCP server in the settings", async () => {
  const { validateWSOutboundMessage } = await import("./validation/ws-outbound.js");
  const transports = [
    { type: "stdio", command: "github-mcp", args: [], env: {} },
    { type: "http", url: "https://docs.example.dev/mcp", headers: {} },
    { type: "sse", url: "https://docs.example.dev/sse", headers: { Authorization: "Bearer x" } },
  ];
  const message = {
    type: "daemon.settings_pages.get.response",
    payload: {
      requestId: "r1",
      settings: {
        jobDefaults: DEFAULT_JOB_DEFAULTS_SETTINGS,
        mcpServers: transports.map((transport, index) => ({
          name: `server-${index}`,
          description: "",
          enabled: true,
          roles: ["worker"],
          transport,
        })),
        cleanup: DEFAULT_CLEANUP_SETTINGS,
      },
    },
  };
  expect(validateWSOutboundMessage({ type: "session", message }).success).toBe(true);
});
