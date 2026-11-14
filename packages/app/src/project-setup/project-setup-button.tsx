import { router } from "expo-router";
import { Settings2 } from "lucide-react-native";
import { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { PressHighlight } from "@/components/ui/press-highlight";
import { buildProjectSetupRoute } from "@/project-setup/routes";
import type { Theme } from "@/styles/theme";

const ThemedSettings = withUnistyles(Settings2);
const mutedMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const foregroundMapping = (theme: Theme) => ({ color: theme.colors.foreground });

/** A small button beside a project's name that opens its Project setup. */
export function ProjectSetupButton({ projectName }: { projectName: string }) {
  const { t } = useTranslation();
  const [hovered, setHovered] = useState(false);
  const open = useCallback(
    () => router.navigate(buildProjectSetupRoute(projectName)),
    [projectName],
  );
  const hoverIn = useCallback(() => setHovered(true), []);
  const hoverOut = useCallback(() => setHovered(false), []);
  return (
    <PressHighlight
      accessibilityRole="link"
      accessibilityLabel={t("project.setupFor", { project: projectName })}
      onPress={open}
      onHoverIn={hoverIn}
      onHoverOut={hoverOut}
      style={[styles.button, hovered && styles.hovered]}
      testID="project-setup-button"
    >
      <ThemedSettings
        size={16}
        strokeWidth={1.8}
        uniProps={hovered ? foregroundMapping : mutedMapping}
      />
    </PressHighlight>
  );
}

const styles = StyleSheet.create((theme) => ({
  button: {
    width: 28,
    height: 28,
    borderRadius: 6,
    alignItems: "center",
    justifyContent: "center",
    alignSelf: "center",
  },
  hovered: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
}));
