import { useTranslation } from "react-i18next";
import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import { NetworkScreen } from "@/network/network-screen";
import { ShellPage } from "@/connections/shell-page";

export default function SettingsRoute() {
  const { t } = useTranslation();
  return (
    <HostRouteBootstrapBoundary>
      <ShellPage title={t("network.title")} screen={NetworkScreen} testID="network-page" />
    </HostRouteBootstrapBoundary>
  );
}
