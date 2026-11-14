import { useLocalSearchParams } from "expo-router";
import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import { useDirectoryDemand } from "@/hooks/use-directory-demand";
import { useHostRouteServerId } from "@/navigation/host-route-context";
import { CompareScreen } from "@/screens/compare-screen";

export default function HostCompareRoute() {
  return (
    <HostRouteBootstrapBoundary>
      <HostCompareRouteContent />
    </HostRouteBootstrapBoundary>
  );
}

function HostCompareRouteContent() {
  const serverId = useHostRouteServerId();
  const params = useLocalSearchParams<{ group?: string }>();
  const group = typeof params.group === "string" ? params.group : "";
  useDirectoryDemand(serverId);
  if (!serverId || !group) return null;
  return <CompareScreen serverId={serverId} group={group} />;
}
