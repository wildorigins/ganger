import { useCallback, useEffect, useState } from "react";
import { getDesktopHost } from "@/desktop/host";
import { useIsLocalDaemon } from "@/hooks/use-is-local-daemon";

type TerminalResult = "finished" | "unsupported" | "failed";

export interface AgentInstall {
  canInstall: (provider: string) => boolean;
  /** false only when Ganger knows the agent is installed here but not signed in. */
  isSignedIn: (provider: string) => boolean | null;
  /** The agent a terminal window is open for, if any. */
  busy: string | null;
  install: (provider: string) => Promise<TerminalResult>;
  signIn: (provider: string) => Promise<TerminalResult>;
}

/**
 * Installing and signing in open a terminal window on this PC, so they are offered only
 * when the host is the daemon running here and the desktop app knows the agent.
 */
export function useAgentInstall(serverId: string): AgentInstall {
  const isLocal = useIsLocalDaemon(serverId);
  const [installable, setInstallable] = useState<string[]>([]);
  const [signedIn, setSignedIn] = useState<Record<string, boolean | null>>({});
  const [busy, setBusy] = useState<string | null>(null);

  const checkSignedIn = useCallback(async (providers: string[]) => {
    const check = getDesktopHost()?.agentSetup?.isSignedIn;
    if (!check) return;
    const results = await Promise.all(
      providers.map(async (provider) => [provider, await check(provider).catch(() => null)]),
    );
    setSignedIn((current) => ({ ...current, ...Object.fromEntries(results) }));
  }, []);

  useEffect(() => {
    const list = getDesktopHost()?.agentSetup?.installable;
    if (!isLocal || !list) return;
    let active = true;
    void list()
      .then((providers) => {
        if (!active) return null;
        setInstallable(providers);
        return checkSignedIn(providers);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [checkSignedIn, isLocal]);

  const canInstall = useCallback(
    (provider: string) => isLocal && installable.includes(provider),
    [installable, isLocal],
  );
  const isSignedIn = useCallback(
    (provider: string) => (canInstall(provider) ? (signedIn[provider] ?? null) : null),
    [canInstall, signedIn],
  );

  const runInTerminal = useCallback(
    async (provider: string, run: ((provider: string) => Promise<TerminalResult>) | undefined) => {
      if (!run) return "unsupported" as const;
      setBusy(provider);
      try {
        return await run(provider);
      } catch {
        return "failed" as const;
      } finally {
        setBusy(null);
        await checkSignedIn([provider]);
      }
    },
    [checkSignedIn],
  );
  const install = useCallback(
    (provider: string) => runInTerminal(provider, getDesktopHost()?.agentSetup?.install),
    [runInTerminal],
  );
  const signIn = useCallback(
    (provider: string) => runInTerminal(provider, getDesktopHost()?.agentSetup?.signIn),
    [runInTerminal],
  );

  return { canInstall, isSignedIn, busy, install, signIn };
}
