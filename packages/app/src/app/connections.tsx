import { useTranslation } from "react-i18next";
import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import { ConnectionsScreen } from "@/connections/connections-screen";
import { ShellPage } from "@/connections/shell-page";

export default function ConnectionsRoute() {
  const { t } = useTranslation();
  return (
    <HostRouteBootstrapBoundary>
      <ShellPage
        title={t("connections.title")}
        screen={ConnectionsScreen}
        testID="connections-page"
      />
    </HostRouteBootstrapBoundary>
  );
}
