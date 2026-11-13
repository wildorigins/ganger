import { useCallback, useEffect, useState } from "react";
import { getDesktopHost } from "@/desktop/host";
import { useIsLocalDaemon } from "@/hooks/use-is-local-daemon";

export interface AgentInstall {
  canInstall: (provider: string) => boolean;
  installing: string | null;
  install: (provider: string) => Promise<"finished" | "unsupported" | "failed">;
}

/**
 * Installing opens a terminal window on this PC, so it is offered only when the
 * host is the daemon running here and the desktop app knows the agent's installer.
 */
export function useAgentInstall(serverId: string): AgentInstall {
  const isLocal = useIsLocalDaemon(serverId);
  const [installable, setInstallable] = useState<string[]>([]);
  const [installing, setInstalling] = useState<string | null>(null);

  useEffect(() => {
    const list = getDesktopHost()?.agentSetup?.installable;
    if (!isLocal || !list) return;
    let active = true;
    void list()
      .then((providers) => {
        if (active) setInstallable(providers);
        return null;
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [isLocal]);

  const canInstall = useCallback(
    (provider: string) => isLocal && installable.includes(provider),
    [installable, isLocal],
  );

  const install = useCallback(async (provider: string) => {
    const run = getDesktopHost()?.agentSetup?.install;
    if (!run) return "unsupported" as const;
    setInstalling(provider);
    try {
      return await run(provider);
    } catch {
      return "failed" as const;
    } finally {
      setInstalling(null);
    }
  }, []);

  return { canInstall, installing, install };
}
