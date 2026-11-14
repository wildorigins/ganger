import { useTranslation } from "react-i18next";
import { PageHeading } from "@/connections/page-parts";

/** Settings > Appearance and keys, board 19.21. */
export function AppearancePage() {
  const { t } = useTranslation();
  return (
    <PageHeading
      title={t("shell.settingsNav.appearance")}
      subtitle={t("shell.pages.appearanceSubtitle")}
    />
  );
}
