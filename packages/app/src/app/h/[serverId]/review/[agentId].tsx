import { useLocalSearchParams } from "expo-router";
import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import { useDirectoryDemand } from "@/hooks/use-directory-demand";
import { ReviewScreen } from "@/job-review/review-screen";
import { useHostRouteServerId } from "@/navigation/host-route-context";

export default function HostReviewRoute() {
  return (
    <HostRouteBootstrapBoundary>
      <HostReviewRouteContent />
    </HostRouteBootstrapBoundary>
  );
}

function HostReviewRouteContent() {
  const serverId = useHostRouteServerId();
  const params = useLocalSearchParams<{ agentId?: string }>();
  const agentId = typeof params.agentId === "string" ? params.agentId : "";
  useDirectoryDemand(serverId);
  if (!serverId || !agentId) return null;
  return <ReviewScreen serverId={serverId} agentId={agentId} />;
}
