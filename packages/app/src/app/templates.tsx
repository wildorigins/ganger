import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import { TemplatesScreen } from "@/screens/templates-screen";

export default function TemplatesRoute() {
  return (
    <HostRouteBootstrapBoundary>
      <TemplatesScreen />
    </HostRouteBootstrapBoundary>
  );
}
