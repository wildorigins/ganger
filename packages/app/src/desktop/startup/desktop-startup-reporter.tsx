import { useEffect } from "react";
import { getDesktopHost } from "@/desktop/host";
import { useAppSettings } from "@/hooks/use-settings";
import type { StartupBlocker } from "@/navigation/host-runtime-bootstrap";
import { useHosts } from "@/runtime/host-runtime";
import { useSessionStore } from "@/stores/session-store";
import { startupGate } from "./startup-gate";
import { countRunningJobs, isCheckingAgents, startupFailure } from "./startup-state";

interface DesktopStartupReporterProps {
  startupBlocker: StartupBlocker;
  anyOnlineHostServerId: string | null;
}

/**
 * Tells the main process what start-up is really doing, for the line under the splash's
 * name, and the app language so the next splash speaks it before the bundle loads.
 */
export function DesktopStartupReporter(props: DesktopStartupReporterProps) {
  if (!getDesktopHost()?.startup) return null;
  return <Reporter {...props} />;
}

function Reporter({ startupBlocker, anyOnlineHostServerId }: DesktopStartupReporterProps) {
  const hosts = useHosts();
  const { settings, isLoading: isLoadingSettings } = useAppSettings();
  const runningJobs = useSessionStore((state) => countRunningJobs(state.sessions));
  const checkingAgents = isCheckingAgents({
    startupBlocker,
    hostCount: hosts.length,
    anyOnlineHostServerId,
  });
  const failure = startupFailure(startupBlocker);

  useEffect(() => {
    startupGate.arm();
  }, []);

  useEffect(() => {
    if (startupGate.reported) return;
    getDesktopHost()?.startup?.report?.({ checkingAgents, runningJobs, failure });
  }, [checkingAgents, failure, runningJobs]);

  useEffect(() => {
    // Until settings load, the language reads as the default, not the person's choice.
    if (isLoadingSettings) return;
    getDesktopHost()?.startup?.report?.({ language: settings.language });
  }, [isLoadingSettings, settings.language]);

  return null;
}
