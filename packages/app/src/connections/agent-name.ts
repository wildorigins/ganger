// The boards name agents by their product, which is not always the provider's own label.
const AGENT_NAMES: Record<string, string> = {
  claude: "Claude Code",
  gemini: "Gemini CLI",
};

export function agentName(entry: { provider: string; label?: string | null }): string {
  return AGENT_NAMES[entry.provider] ?? entry.label ?? entry.provider;
}
