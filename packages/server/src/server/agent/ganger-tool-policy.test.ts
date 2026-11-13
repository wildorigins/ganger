import { describe, expect, test } from "vitest";
import type { ProviderGangerToolsPolicy } from "@ganger/protocol/provider-config";

import { isGangerToolEnabled, resolveGangerToolPolicy } from "./ganger-tool-policy.js";

describe("Ganger tool policy", () => {
  test("defaults to all Ganger tools and resolves only the exact provider ID", () => {
    const customPolicy = {
      enabled: true,
      disabledTools: ["list_agents"],
    } satisfies ProviderGangerToolsPolicy;

    expect(
      resolveGangerToolPolicy("custom-claude", {
        claude: { gangerTools: { enabled: false } },
        "custom-claude": { gangerTools: customPolicy },
      }),
    ).toBe(customPolicy);
    expect(resolveGangerToolPolicy("other-custom", { claude: { gangerTools: customPolicy } })).toBe(
      undefined,
    );
    expect(isGangerToolEnabled(undefined, "list_agents")).toBe(true);
  });

  test("applies the provider gate and sparse disabled tools without filtering speak", () => {
    expect(isGangerToolEnabled({ enabled: false }, "list_agents")).toBe(false);
    expect(isGangerToolEnabled({ enabled: false }, "speak")).toBe(true);
    expect(
      isGangerToolEnabled({ enabled: true, disabledTools: ["list_agents"] }, "list_agents"),
    ).toBe(false);
    expect(
      isGangerToolEnabled({ enabled: true, disabledTools: ["list_agents"] }, "create_agent"),
    ).toBe(true);
  });
});
