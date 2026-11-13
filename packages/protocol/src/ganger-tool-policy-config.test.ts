import { describe, expect, test } from "vitest";

import { MutableDaemonConfigPatchSchema, MutableDaemonConfigSchema } from "./messages.js";
import { ProviderOverrideSchema, ProviderGangerToolsPolicySchema } from "./provider-config.js";

describe("provider Ganger-tool policy", () => {
  test("accepts arbitrary tool IDs and leaves an empty policy enabled by default", () => {
    expect(
      ProviderGangerToolsPolicySchema.parse({
        disabledTools: ["future_tool", "browser_future_tool"],
      }),
    ).toEqual({
      disabledTools: ["future_tool", "browser_future_tool"],
    });
    expect(ProviderGangerToolsPolicySchema.parse({})).toEqual({});
    expect(ProviderOverrideSchema.parse({}).gangerTools).toBeUndefined();
  });

  test("accepts gangerTools on persisted provider overrides", () => {
    expect(
      ProviderOverrideSchema.parse({
        extends: "claude",
        gangerTools: {
          enabled: false,
          disabledTools: ["create_workspace"],
        },
      }).gangerTools,
    ).toEqual({
      enabled: false,
      disabledTools: ["create_workspace"],
    });
  });

  test("accepts gangerTools when reading and patching mutable daemon providers", () => {
    expect(
      MutableDaemonConfigSchema.parse({
        mcp: { injectIntoAgents: true },
        providers: {
          codex: {
            gangerTools: { enabled: false, disabledTools: ["future_tool"] },
          },
        },
      }).providers.codex?.gangerTools,
    ).toEqual({
      enabled: false,
      disabledTools: ["future_tool"],
    });

    expect(
      MutableDaemonConfigPatchSchema.parse({
        providers: {
          codex: {
            gangerTools: { disabledTools: ["browser_future_tool"] },
          },
        },
      }).providers?.codex?.gangerTools,
    ).toEqual({ disabledTools: ["browser_future_tool"] });
  });
});
