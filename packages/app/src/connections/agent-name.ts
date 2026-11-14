// The boards name agents by their product, which is not always the provider's own label: the
// provider list calls Claude Code "Claude", and a local runtime the host has not described yet
// has only its id.
const AGENT_NAMES: Record<string, string> = {
  claude: "Claude Code",
  gemini: "Gemini CLI",
  ollama: "Ollama",
  lmstudio: "LM Studio",
};

export function agentName(entry: { provider: string; label?: string | null }): string {
  return AGENT_NAMES[entry.provider] ?? entry.label ?? entry.provider;
}

/** The product name for a provider id, using the host's provider list for the ones it knows. */
export function agentNameFor(
  provider: string,
  entries: readonly { provider: string; label?: string | null }[] | undefined,
): string {
  return agentName({
    provider,
    label: entries?.find((entry) => entry.provider === provider)?.label,
  });
}
