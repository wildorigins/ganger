import { useTranslation } from "react-i18next";
import { PageHeading } from "@/connections/page-parts";

/** Settings > Permissions and limits, board 19.19. */
export function PermissionsPage() {
  const { t } = useTranslation();
  return (
    <PageHeading
      title={t("shell.settingsNav.permissions")}
      subtitle={t("shell.pages.permissionsSubtitle")}
    />
  );
}
