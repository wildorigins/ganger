import { useLocalSearchParams } from "expo-router";
import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import { ProjectSetupScreen } from "@/screens/project-setup-screen";

export default function ProjectSetupRoute() {
  const params = useLocalSearchParams<{ name?: string }>();
  const name = typeof params.name === "string" ? params.name : "";
  return (
    <HostRouteBootstrapBoundary>
      <ProjectSetupScreen name={name} />
    </HostRouteBootstrapBoundary>
  );
}
