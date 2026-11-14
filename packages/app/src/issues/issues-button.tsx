import { CircleDot } from "lucide-react-native";
import { useCallback, useState } from "react";
import { Text } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { PressHighlight } from "@/components/ui/press-highlight";
import { useFetchQuery } from "@/data/query";
import { useIssuesDialogStore } from "@/issues/issues-dialog-store";
import { useGitHubProjects } from "@/issues/use-open-issues";
import { useProjectChoices } from "@/pages/project-options";
import { readJobs } from "@/project-setup/project-config-edit";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import type { Theme } from "@/styles/theme";

const ThemedIssue = withUnistyles(CircleDot);
const secondaryMapping = (theme: Theme) => ({ color: theme.colors.foregroundSecondary });

/**
 * "Issues" in the Board's goal bar, for projects on GitHub. A project can turn it off in Project
 * setup with "Show open issues when starting a job".
 */
export function IssuesButton({ projectName }: { projectName: string | null }) {
  const { t } = useTranslation();
  const open = useIssuesDialogStore((state) => state.open);
  const projects = useGitHubProjects(useProjectChoices());
  const project = projectName
    ? (projects.find((entry) => entry.name === projectName) ?? null)
    : (projects[0] ?? null);
  const client = useHostRuntimeClient(project?.serverId ?? "");
  const config = useFetchQuery({
    queryKey: ["project-config", project?.serverId ?? "", project?.repoRoot ?? ""],
    queryFn: () => client!.readProjectConfig(project!.repoRoot),
    enabled: Boolean(client && project),
    dataShape: "value",
    staleTimeMs: 30_000,
    retry: false,
  });
  const [hovered, setHovered] = useState(false);
  const press = useCallback(() => open(projectName), [open, projectName]);
  const hoverIn = useCallback(() => setHovered(true), []);
  const hoverOut = useCallback(() => setHovered(false), []);
  const settings = config.data?.ok ? readJobs(config.data.config ?? {}) : {};
  if (!project || settings.showIssues === false) return null;
  return (
    <PressHighlight
      accessibilityRole="button"
      accessibilityLabel={t("issues.title")}
      onPress={press}
      onHoverIn={hoverIn}
      onHoverOut={hoverOut}
      style={[styles.button, hovered && styles.hovered]}
      testID="board-issues"
    >
      <ThemedIssue size={15} strokeWidth={1.9} uniProps={secondaryMapping} />
      <Text numberOfLines={1} style={styles.label}>
        {t("issues.button")}
      </Text>
    </PressHighlight>
  );
}

const styles = StyleSheet.create((theme) => ({
  button: {
    height: 32,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: 16,
    flexShrink: 0,
  },
  hovered: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
  label: {
    fontSize: 13,
    color: theme.colors.foregroundSecondary,
  },
}));
