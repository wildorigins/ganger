import type { DraftAgentControlsProps } from "@/composer/agent-controls";
import type { AgentMode } from "@ganger/protocol/agent-types";

/**
 * The modes offered side by side and by the shortcut. One that never asks is left to the menu,
 * so nobody lands in it by pressing a key once too often; it shows while it is the mode in use.
 */
export function everydayAgentModes<Mode extends AgentMode>(
  modeOptions: readonly Mode[],
  selectedMode: string | null | undefined,
): Mode[] {
  return modeOptions.filter((mode) => mode.colorTier !== "dangerous" || mode.id === selectedMode);
}

export function resolveNextAgentModeId({
  modeOptions,
  selectedMode,
  refusedModeIds,
}: {
  modeOptions: readonly AgentMode[];
  selectedMode: string | null | undefined;
  /** Modes the host has turned down for this agent, which the shortcut steps over. */
  refusedModeIds?: ReadonlySet<string>;
}): string | null {
  const modes = everydayAgentModes(modeOptions, selectedMode).filter(
    (mode) => mode.id === selectedMode || !refusedModeIds?.has(mode.id),
  );
  if (modes.length < 2) return null;

  const selectedIndex = modes.findIndex((mode) => mode.id === selectedMode);
  const currentIndex = selectedIndex >= 0 ? selectedIndex : 0;
  const nextIndex = (currentIndex + 1) % modes.length;
  return modes[nextIndex]?.id ?? null;
}

export function resolveAgentControlsMode(agentControls?: DraftAgentControlsProps) {
  return agentControls ? "draft" : "ready";
}
