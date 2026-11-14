import { Redirect } from "expo-router";
import { useIsCompactFormFactor } from "@/constants/layout";
import SettingsScreen from "@/screens/settings-screen";
import { buildGangerSettingsRoute } from "@/shell/settings-sections";

const ROOT_VIEW = { kind: "root" as const };

export default function SettingsIndexRoute() {
  const isCompactLayout = useIsCompactFormFactor();

  // On a desktop Settings opens on its first section, with the sections in the rail.
  if (!isCompactLayout) {
    return <Redirect href={buildGangerSettingsRoute("connections")} />;
  }

  return <SettingsScreen view={ROOT_VIEW} />;
}
