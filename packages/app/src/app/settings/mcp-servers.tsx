import { useTranslation } from "react-i18next";
import { HostRouteBootstrapBoundary } from "@/components/host-route-bootstrap-boundary";
import { ShellPage } from "@/connections/shell-page";
import { McpServersPage } from "@/settings-pages/mcp-servers-page";

export default function SettingsRoute() {
  const { t } = useTranslation();
  return (
    <HostRouteBootstrapBoundary>
      <ShellPage
        title={t("shell.settingsNav.mcpServers")}
        screen={McpServersPage}
        testID="settings-mcp-servers-page"
      />
    </HostRouteBootstrapBoundary>
  );
}
