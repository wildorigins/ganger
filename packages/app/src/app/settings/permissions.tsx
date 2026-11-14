import { useTranslation } from "react-i18next";
import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import { ShellPage } from "@/connections/shell-page";
import { PermissionsPage } from "@/settings-pages/permissions-page";

export default function SettingsRoute() {
  const { t } = useTranslation();
  return (
    <HostRouteBootstrapBoundary>
      <ShellPage
        title={t("shell.settingsNav.permissions")}
        screen={PermissionsPage}
        testID="settings-permissions-page"
      />
    </HostRouteBootstrapBoundary>
  );
}
