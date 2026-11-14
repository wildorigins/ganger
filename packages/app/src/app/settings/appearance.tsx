import { useTranslation } from "react-i18next";
import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import { ShellPage } from "@/connections/shell-page";
import { AppearancePage } from "@/settings-pages/appearance-page";

export default function SettingsRoute() {
  const { t } = useTranslation();
  return (
    <HostRouteBootstrapBoundary>
      <ShellPage
        title={t("shell.settingsNav.appearance")}
        screen={AppearancePage}
        testID="settings-appearance-page"
      />
    </HostRouteBootstrapBoundary>
  );
}
