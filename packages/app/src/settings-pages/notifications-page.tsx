import { useTranslation } from "react-i18next";
import { PageHeading } from "@/connections/page-parts";

/** Settings > Notifications, board 19.20. */
export function NotificationsPage() {
  const { t } = useTranslation();
  return (
    <PageHeading
      title={t("shell.settingsNav.notifications")}
      subtitle={t("shell.pages.notificationsSubtitle")}
    />
  );
}
