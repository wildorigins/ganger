import type { StartupBlocker } from "@/navigation/host-runtime-bootstrap";

interface RunningJobCandidate {
  status: string;
  turn: { phase: string };
  archivedAt?: Date | null;
  background?: boolean;
}

/** Jobs the board shows in Working: what a reopened Ganger is picking up. */
export function countRunningJobs(
  sessions: Record<string, { agents: Map<string, RunningJobCandidate> } | undefined>,
): number {
  let count = 0;
  for (const session of Object.values(sessions)) {
    if (!session) continue;
    for (const agent of session.agents.values()) {
      if (agent.background || agent.archivedAt) continue;
      if (agent.turn.phase === "open" || agent.status === "running") count += 1;
    }
  }
  return count;
}

/** The built-in daemon is starting, or saved hosts are still being tried and none answer yet. */
export function isCheckingAgents(input: {
  startupBlocker: StartupBlocker;
  hostCount: number;
  anyOnlineHostServerId: string | null;
}): boolean {
  if (input.startupBlocker.kind === "managed-daemon-starting") return true;
  if (input.startupBlocker.kind === "managed-daemon-error") return false;
  return input.hostCount > 0 && input.anyOnlineHostServerId === null;
}

/**
 * A host that answered is still sending its first list of jobs. Hosts that are offline or
 * still connecting do not count: an unreachable remote must not keep the window hidden.
 */
export function isFirstJobListPending(
  snapshots: ReadonlyArray<{ connectionStatus: string; agentDirectoryStatus: string } | null>,
): boolean {
  return snapshots.some(
    (snapshot) =>
      snapshot?.connectionStatus === "online" &&
      snapshot.agentDirectoryStatus === "initial_loading",
  );
}

export function startupFailure(startupBlocker: StartupBlocker): "service" | null {
  return startupBlocker.kind === "managed-daemon-error" ? "service" : null;
}
