import { Redirect } from "expo-router";
import { useHostRouteServerId } from "@/navigation/host-route-context";
import {
  resolveHostIndexRoute,
  resolveWorkspaceSelectionStatus,
} from "@/navigation/host-runtime-bootstrap";
import { StartupSplashScreen } from "@/screens/startup-splash-screen";
import { StartupHold } from "@/desktop/startup/startup-gate";
import { useTabToRestore } from "@/shell/tabs/routes";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useHasHydratedWorkspaces, useWorkspaceExists } from "@/stores/session-store-hooks";
import {
  useIsLastWorkspaceSelectionHydrated,
  useLastWorkspaceSelection,
} from "@/stores/navigation-active-workspace-store";

export default function HostIndexRoute() {
  const serverId = useHostRouteServerId();
  const isCompact = useIsCompactFormFactor();
  const workspaceSelection = useLastWorkspaceSelection();
  const isWorkspaceSelectionLoaded = useIsLastWorkspaceSelectionHydrated();
  const workspaceSelectionWorkspaceId =
    workspaceSelection?.serverId === serverId ? workspaceSelection.workspaceId : null;
  const hasHydratedWorkspaces = useHasHydratedWorkspaces(serverId);
  const workspaceSelectionExists = useWorkspaceExists(serverId, workspaceSelectionWorkspaceId);

  const tabToRestore = useTabToRestore();

  if (!serverId || !isWorkspaceSelectionLoaded || tabToRestore === "loading") {
    return <StartupSplashScreen />;
  }

  return (
    <>
      {/* Hold the desktop window hidden across the redirect to the screen it lands on. */}
      <StartupHold />
      <Redirect
        href={resolveHostIndexRoute({
          serverId,
          opensOnBoard: !isCompact,
          tabToRestore: isCompact ? null : tabToRestore,
          workspaceSelection,
          workspaceSelectionStatus: resolveWorkspaceSelectionStatus({
            hasHydratedWorkspaces,
            workspaceExists: workspaceSelectionExists,
          }),
        })}
      />
    </>
  );
}
