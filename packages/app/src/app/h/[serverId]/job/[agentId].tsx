import { useLocalSearchParams } from "expo-router";
import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import { useDirectoryDemand } from "@/hooks/use-directory-demand";
import { useHostRouteServerId } from "@/navigation/host-route-context";
import { JobScreen } from "@/screens/job-screen";

export default function HostJobRoute() {
  return (
    <HostRouteBootstrapBoundary>
      <HostJobRouteContent />
    </HostRouteBootstrapBoundary>
  );
}

function HostJobRouteContent() {
  const serverId = useHostRouteServerId();
  const params = useLocalSearchParams<{ agentId?: string }>();
  const agentId = typeof params.agentId === "string" ? params.agentId : "";
  useDirectoryDemand(serverId);
  if (!serverId || !agentId) return null;
  return <JobScreen serverId={serverId} agentId={agentId} />;
}
