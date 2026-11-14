/**
 * What each built-in usage source reads and calls. Plan limits are always on, so these decide
 * which sources run at all: a source runs only for agents that are installed here, and never
 * once the user turns one of its addresses off on the network list.
 */
export interface UsageSourceNeeds {
  /**
   * The Ganger agents whose sign-in the source reads. Empty for a command-line tool Ganger does
   * not run itself: that source looks for its own sign-in on this PC, reading files only.
   */
  providers: readonly string[];
  /** Where it asks for the limits, with the agent's own sign-in. */
  hosts: readonly string[];
  /** The agent whose own sign-in fixes a login the vendor no longer accepts. */
  signIn?: string;
}

export const USAGE_SOURCE_NEEDS: Readonly<Record<string, UsageSourceNeeds>> = {
  claude: {
    providers: ["claude", "pi", "omp"],
    // platform.claude.com renews the sign-in.
    hosts: ["api.anthropic.com", "platform.claude.com"],
    signIn: "claude",
  },
  codex: {
    providers: ["codex", "opencode", "pi", "omp"],
    hosts: ["chatgpt.com"],
    signIn: "codex",
  },
  copilot: { providers: ["copilot"], hosts: ["api.github.com"] },
  grok: { providers: ["grok"], hosts: ["cli-chat-proxy.grok.com"], signIn: "grok" },
  "opencode-go": { providers: ["opencode"], hosts: ["opencode.ai"], signIn: "opencode" },
  cursor: { providers: [], hosts: ["api2.cursor.sh"] },
  kimi: { providers: [], hosts: ["api.kimi.com"] },
  minimax: { providers: [], hosts: ["api.minimax.io", "api.minimaxi.com"] },
  zai: { providers: [], hosts: ["api.z.ai"] },
};

export interface UsageGate {
  /** Agents installed on this PC. */
  installedProviders(): Promise<readonly string[]>;
  /** Whether the user turned this address off on the network list. */
  isTurnedOff(host: string): boolean;
}

/** Whether a source may run now. Sources from plugins the user added always may. */
export async function isUsageSourceActive(
  sourceId: string,
  gate: UsageGate,
  installed: () => Promise<readonly string[]>,
): Promise<boolean> {
  const needs = USAGE_SOURCE_NEEDS[sourceId];
  if (!needs) return true;
  if (needs.hosts.some((host) => gate.isTurnedOff(host))) return false;
  if (needs.providers.length === 0) return true;
  const providers = await installed();
  return needs.providers.some((provider) => providers.includes(provider));
}
