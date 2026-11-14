import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import { JobsScreen } from "@/screens/jobs-screen";

export default function JobsRoute() {
  return (
    <HostRouteBootstrapBoundary>
      <JobsScreen />
    </HostRouteBootstrapBoundary>
  );
}
