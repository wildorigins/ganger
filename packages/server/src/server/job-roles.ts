import type { JobRole, JobRoles } from "@ganger/protocol/messages";

import type { JobRolesStore } from "./session/daemon/daemon-session.js";

const ROLE_NAMES = ["planner", "worker", "reviewer"] as const;

interface SettingsOwner {
  persistedDaemonSettings(): { jobRoles?: Partial<Record<(typeof ROLE_NAMES)[number], JobRole>> };
  persistAppliedDaemonSettings(patch: {
    jobRoles?: Partial<Record<(typeof ROLE_NAMES)[number], JobRole>>;
  }): Promise<void>;
}

/**
 * Applies a change to the job roles: a role set to null is cleared, a missing
 * one keeps its value.
 */
export function mergeJobRoles(current: JobRoles, patch: JobRoles): JobRoles {
  const next: JobRoles = {};
  for (const name of ROLE_NAMES) {
    const value = name in patch ? patch[name] : current[name];
    if (!value) continue;
    const provider = value.provider.trim();
    if (!provider) throw new Error(`Pick a provider for the ${name}.`);
    const model = value.model?.trim();
    next[name] = model ? { provider, model } : { provider };
  }
  return next;
}

/** Job roles kept in config.json under `daemon.jobRoles`. */
export function createJobRolesStore(owner: SettingsOwner): JobRolesStore {
  const read = (): JobRoles => ({ ...owner.persistedDaemonSettings().jobRoles });
  return {
    get: read,
    async set(patch) {
      const next = mergeJobRoles(read(), patch);
      const stored: Partial<Record<(typeof ROLE_NAMES)[number], JobRole>> = {};
      for (const name of ROLE_NAMES) {
        const role = next[name];
        if (role) stored[name] = role;
      }
      await owner.persistAppliedDaemonSettings({ jobRoles: stored });
      return next;
    },
  };
}
