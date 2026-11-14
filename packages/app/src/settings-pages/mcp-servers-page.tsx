import { useTranslation } from "react-i18next";
import { PageHeading } from "@/connections/page-parts";

/** Settings > MCP servers, board 19.18. */
export function McpServersPage() {
  const { t } = useTranslation();
  return (
    <PageHeading
      title={t("shell.settingsNav.mcpServers")}
      subtitle={t("shell.pages.mcpServersSubtitle")}
    />
  );
}
