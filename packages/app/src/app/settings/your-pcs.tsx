import { useTranslation } from "react-i18next";
import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import { ShellPage } from "@/connections/shell-page";
import { YourPcsPage } from "@/sharing/your-pcs-page";

export default function SettingsRoute() {
  const { t } = useTranslation();
  return (
    <HostRouteBootstrapBoundary>
      <ShellPage
        title={t("sharing.yourPcs")}
        screen={YourPcsPage}
        testID="settings-your-pcs-page"
      />
    </HostRouteBootstrapBoundary>
  );
}
