import { useTranslation } from "react-i18next";
import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import { ShellPage } from "@/connections/shell-page";
import { NetworkScreen } from "@/network/network-screen";

export default function NetworkRoute() {
  const { t } = useTranslation();
  return (
    <HostRouteBootstrapBoundary>
      <ShellPage title={t("network.title")} screen={NetworkScreen} testID="network-page" />
    </HostRouteBootstrapBoundary>
  );
}
