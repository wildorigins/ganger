import { useLocalSearchParams } from "expo-router";
import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useDirectoryDemand } from "@/hooks/use-directory-demand";
import { useHostRouteServerId } from "@/navigation/host-route-context";
import { ChatDraftScreen } from "@/screens/chat-draft-screen";

export default function HostDraftRoute() {
  return (
    <HostRouteBootstrapBoundary>
      <HostDraftRouteContent />
    </HostRouteBootstrapBoundary>
  );
}

function HostDraftRouteContent() {
  const serverId = useHostRouteServerId();
  const isCompact = useIsCompactFormFactor();
  const params = useLocalSearchParams<{ draftId?: string }>();
  const draftId = typeof params.draftId === "string" ? params.draftId : "";
  useDirectoryDemand(serverId);
  // On wide screens the tab deck draws it, so it stays as it was behind other tabs.
  if (!serverId || !draftId || !isCompact) return null;
  return <ChatDraftScreen draftId={draftId} />;
}
