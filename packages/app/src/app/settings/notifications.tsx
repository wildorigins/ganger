import { useTranslation } from "react-i18next";
import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import { ShellPage } from "@/connections/shell-page";
import { NotificationsPage } from "@/settings-pages/notifications-page";

export default function SettingsRoute() {
  const { t } = useTranslation();
  return (
    <HostRouteBootstrapBoundary>
      <ShellPage
        title={t("shell.settingsNav.notifications")}
        screen={NotificationsPage}
        testID="settings-notifications-page"
      />
    </HostRouteBootstrapBoundary>
  );
}
