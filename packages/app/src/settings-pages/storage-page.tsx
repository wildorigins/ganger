import { useTranslation } from "react-i18next";
import { PageHeading } from "@/connections/page-parts";

/** Settings > Storage, board 19.22. */
export function StoragePage() {
  const { t } = useTranslation();
  return (
    <PageHeading
      title={t("shell.settingsNav.storage")}
      subtitle={t("shell.pages.storageSubtitle")}
    />
  );
}
