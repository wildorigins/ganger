import { router } from "expo-router";
import { Check, Globe, Search } from "lucide-react-native";
import { memo, useCallback, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { AdaptiveModalSheet } from "@/components/adaptive-modal-sheet";
import { Button } from "@/components/ui/button";
import { PressHighlight } from "@/components/ui/press-highlight";
import { SelectField } from "@/components/ui/select-field";
import { useToast } from "@/contexts/toast-api-context";
import { useFetchQuery } from "@/data/query";
import { PlannerSheet } from "@/board/planner-sheet";
import { startProjectJob } from "@/jobs/start-project-job";
import { CheckRow } from "@/pages/page-kit";
import { useAgentOptions } from "@/pages/project-options";
import { useNewJobProjects } from "@/sharing/new-job-pcs";
import { useHostFeature } from "@/runtime/host-features";
import { getHostRuntimeStore, useHostRuntimeClient } from "@/runtime/host-runtime";
import { ShellTextInput } from "@/shell/shell-text-input";
import { buildGangerSettingsRoute } from "@/shell/settings-sections";
import { WEIGHT_MEDIUM } from "@/shell/frame-type";
import {
  filterIssues,
  issueJobPrompt,
  issueLabels,
  plannerGoal,
  type IssuesAuthState,
  type OpenIssue,
} from "@/issues/issues-model";
import { useIssuesDialogStore } from "@/issues/issues-dialog-store";
import { useGitHubProjects, useOpenIssues, type GitHubProject } from "@/issues/use-open-issues";
import type { Theme } from "@/styles/theme";

const ThemedSearch = withUnistyles(Search);
const ThemedCheck = withUnistyles(Check);
const ThemedGlobe = withUnistyles(Globe);
const mutedMapping = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const accentMapping = (theme: Theme) => ({ color: theme.colors.accent });
const accentForegroundMapping = (theme: Theme) => ({ color: theme.colors.accentForeground });

const CHECKED = { checked: true } as const;
const UNCHECKED = { checked: false } as const;

const AUTH_MESSAGE: Record<Exclude<IssuesAuthState, "authenticated">, string> = {
  cli_missing: "issues.ghMissing",
  unauthenticated: "issues.signedOut",
  no_remote: "issues.noRemote",
  error: "issues.loadFailed",
};

/** The agent new jobs go to: the host's worker, else the first agent set up. */
function useWorkerAgent(
  serverId: string | null,
): { provider: string; model: string | null } | null {
  const client = useHostRuntimeClient(serverId ?? "");
  const supported = useHostFeature(serverId, "jobRoles");
  const agents = useAgentOptions(serverId);
  const roles = useFetchQuery({
    queryKey: ["job-roles", serverId ?? ""],
    queryFn: () => client!.getJobRoles(),
    enabled: Boolean(client && supported),
    dataShape: "value",
    staleTimeMs: 60_000,
  });
  const worker = roles.data?.worker;
  if (worker?.provider) return { provider: worker.provider, model: worker.model ?? null };
  const first = agents[0]?.value;
  return first ? { provider: first, model: null } : null;
}

const IssueRow = memo(function IssueRow({
  issue,
  selected,
  onToggle,
}: {
  issue: OpenIssue;
  selected: boolean;
  onToggle: (issue: OpenIssue) => void;
}) {
  const toggle = useCallback(() => onToggle(issue), [issue, onToggle]);
  return (
    <PressHighlight
      accessibilityRole="checkbox"
      accessibilityState={selected ? CHECKED : UNCHECKED}
      accessibilityLabel={issue.title}
      onPress={toggle}
      style={styles.issue}
      testID="issue-row"
    >
      <View style={[styles.box, selected && styles.boxChecked]}>
        {selected ? (
          <ThemedCheck size={13} strokeWidth={3} uniProps={accentForegroundMapping} />
        ) : null}
      </View>
      <Text style={styles.number}>{`#${issue.number}`}</Text>
      <Text numberOfLines={1} style={styles.issueTitle}>
        {issue.title}
      </Text>
      <View style={styles.labels}>
        {issue.labels.slice(0, 3).map((label) => (
          <View key={label} style={styles.chip}>
            <Text numberOfLines={1} style={styles.chipText}>
              {label}
            </Text>
          </View>
        ))}
      </View>
    </PressHighlight>
  );
});

function IssuesFooter({
  count,
  plan,
  starting,
  onCancel,
  onStart,
}: {
  count: number;
  plan: boolean;
  starting: boolean;
  onCancel: () => void;
  onStart: () => void;
}) {
  const { t } = useTranslation();
  const openNetwork = useCallback(() => router.navigate(buildGangerSettingsRoute("network")), []);
  let startLabel = t(count === 1 ? "issues.startOne" : "issues.startMany", { count });
  if (plan) startLabel = t("issues.plan");
  return (
    <View style={styles.footer}>
      <PressHighlight accessibilityRole="link" onPress={openNetwork} style={styles.signIn}>
        <ThemedGlobe size={15} strokeWidth={1.8} uniProps={accentMapping} />
        <Text numberOfLines={1} style={styles.signInText}>
          {t("issues.signInNote")}
        </Text>
      </PressHighlight>
      <View style={styles.spacer} />
      <Button variant="outline" onPress={onCancel}>
        {t("issues.cancel")}
      </Button>
      <Button
        variant="default"
        onPress={onStart}
        disabled={count === 0}
        loading={starting}
        testID="issues-start"
      >
        {startLabel}
      </Button>
    </View>
  );
}

function IssueList({
  project,
  query,
  selected,
  onToggle,
}: {
  project: GitHubProject | null;
  query: string;
  selected: ReadonlySet<number>;
  onToggle: (issue: OpenIssue) => void;
}) {
  const { t } = useTranslation();
  const { issues, authState, error, loading } = useOpenIssues(project);
  const shown = useMemo(() => filterIssues(issues, query), [issues, query]);
  let message: string | null = null;
  if (!project) message = t("issues.noGitHubProjects");
  else if (authState !== "authenticated")
    message = t(AUTH_MESSAGE[authState], { error: error ?? "" });
  else if (error) message = t("issues.loadFailed", { error });
  else if (loading) message = t("issues.loading");
  else if (issues.length === 0) message = t("issues.none");
  return (
    <View style={styles.list}>
      <Text style={styles.listHeader}>
        {t("issues.selected", { selected: selected.size, total: issues.length })}
      </Text>
      {message ? (
        <Text style={styles.message}>{message}</Text>
      ) : (
        <ScrollView style={styles.listScroll}>
          {shown.map((issue) => (
            <IssueRow
              key={issue.number}
              issue={issue}
              selected={selected.has(issue.number)}
              onToggle={onToggle}
            />
          ))}
        </ScrollView>
      )}
    </View>
  );
}

/** Board 19.11: pick open GitHub issues and start jobs from them, or plan them as one goal. */
export function StartFromIssuesDialog({
  initialProject,
  onClose,
}: {
  initialProject: string;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const projects = useGitHubProjects(useNewJobProjects());
  const [projectKey, setProjectKey] = useState<string | null>(null);
  const project =
    projects.find((entry) => entry.key === projectKey) ??
    projects.find((entry) => entry.name === initialProject) ??
    projects[0] ??
    null;
  const { issues } = useOpenIssues(project);
  const worker = useWorkerAgent(project?.serverId ?? null);
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [plan, setPlan] = useState(false);
  const [closeWithPullRequest, setCloseWithPullRequest] = useState(true);
  const [starting, setStarting] = useState(false);
  const [plannerGoalText, setPlannerGoalText] = useState<string | null>(null);

  const projectOptions = useMemo(
    () => projects.map((entry) => ({ id: entry.key, value: entry.key, label: entry.repo })),
    [projects],
  );
  const projectDisplay = useMemo(() => (project ? { label: project.repo } : null), [project]);
  const changeProject = useCallback((key: string) => {
    setProjectKey(key);
    setSelected(new Set());
  }, []);
  const toggle = useCallback((issue: OpenIssue) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(issue.number)) next.delete(issue.number);
      else next.add(issue.number);
      return next;
    });
  }, []);
  const setOneEach = useCallback((value: boolean) => setPlan(!value), []);

  const start = useCallback(async () => {
    if (!project) return;
    const chosen = issues.filter((issue) => selected.has(issue.number));
    if (plan) {
      setPlannerGoalText(plannerGoal({ issues: chosen, repo: project.repo, closeWithPullRequest }));
      return;
    }
    const client = getHostRuntimeStore().getClient(project.serverId);
    if (!client || !worker) {
      toast.error(t("issues.noAgent"));
      return;
    }
    setStarting(true);
    try {
      for (const issue of chosen) {
        await startProjectJob(client, {
          projectId: project.projectId,
          repoRoot: project.repoRoot,
          title: issue.title,
          prompt: issueJobPrompt({ issue, repo: project.repo, closeWithPullRequest }),
          provider: worker.provider,
          model: worker.model,
          labels: issueLabels(issue, project.repo),
        });
      }
      toast.show(
        t(chosen.length === 1 ? "issues.startedOne" : "issues.startedMany", {
          count: chosen.length,
        }),
      );
      onClose();
    } catch (error) {
      toast.error(
        t("issues.startFailed", { error: error instanceof Error ? error.message : String(error) }),
      );
    } finally {
      setStarting(false);
    }
  }, [closeWithPullRequest, issues, onClose, plan, project, selected, t, toast, worker]);

  const handleStart = useCallback(() => void start(), [start]);
  const header = useMemo(() => ({ title: t("issues.title") }), [t]);
  const footer = useMemo(
    () => (
      <IssuesFooter
        count={selected.size}
        plan={plan}
        starting={starting}
        onCancel={onClose}
        onStart={handleStart}
      />
    ),
    [handleStart, onClose, plan, selected.size, starting],
  );
  const closePlanner = useCallback(
    (started: boolean) => {
      setPlannerGoalText(null);
      if (started) onClose();
    },
    [onClose],
  );

  if (plannerGoalText !== null) {
    return (
      <PlannerSheet
        initialGoal={plannerGoalText}
        projectName={project?.name ?? null}
        onClose={closePlanner}
      />
    );
  }

  return (
    <AdaptiveModalSheet
      visible
      header={header}
      onClose={onClose}
      desktopMaxWidth={680}
      footer={footer}
      testID="issues-dialog"
    >
      <View style={styles.body}>
        <View style={styles.toolbar}>
          <View style={styles.repo}>
            <SelectField
              label={t("issues.repo")}
              field={false}
              value={project?.key ?? null}
              selectedDisplay={projectDisplay}
              options={projectOptions}
              onChange={changeProject}
              placeholder={t("issues.repo")}
              emptyText={t("issues.noGitHubProjects")}
            />
          </View>
          <View style={styles.filter}>
            <ThemedSearch size={14} strokeWidth={2} uniProps={mutedMapping} />
            <ShellTextInput
              initialValue=""
              onChangeText={setQuery}
              placeholder={t("issues.filterPlaceholder")}
              accessibilityLabel={t("issues.filterLabel")}
              style={styles.filterInput}
              testID="issues-filter"
            />
          </View>
        </View>
        <IssueList project={project} query={query} selected={selected} onToggle={toggle} />
        <View style={styles.options}>
          <Text style={styles.optionsTitle}>{t("issues.howTitle")}</Text>
          <CheckRow
            checked={!plan}
            onChange={setOneEach}
            label={t("issues.oneEach")}
            description={t("issues.oneEachHint")}
          />
          <CheckRow
            checked={plan}
            onChange={setPlan}
            label={t("issues.planner")}
            description={t("issues.plannerHint")}
          />
          <CheckRow
            checked={closeWithPullRequest}
            onChange={setCloseWithPullRequest}
            label={t("issues.closeWithPullRequest")}
          />
        </View>
      </View>
    </AdaptiveModalSheet>
  );
}

/** Mounted by the Board, so the button there and the command palette open the same dialog. */
export function IssuesDialogHost() {
  const projectName = useIssuesDialogStore((state) => state.projectName);
  const close = useIssuesDialogStore((state) => state.close);
  if (projectName === null) return null;
  return <StartFromIssuesDialog initialProject={projectName} onClose={close} />;
}

const styles = StyleSheet.create((theme) => ({
  body: {
    gap: 14,
  },
  toolbar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  repo: {
    width: 230,
    flexShrink: 0,
  },
  filter: {
    flex: 1,
    height: 32,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
    paddingHorizontal: 10,
    borderRadius: 6,
    borderWidth: 1,
    borderColor: theme.colors.borderField,
    backgroundColor: theme.colors.surfaceField,
  },
  filterInput: {
    flex: 1,
    minWidth: 0,
    height: 30,
    outlineWidth: 0,
    fontSize: 13,
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.ui,
  },
  list: {
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.border,
    overflow: "hidden",
  },
  listHeader: {
    height: 36,
    lineHeight: 36,
    paddingHorizontal: 14,
    fontSize: 12,
    color: theme.colors.foregroundMuted,
  },
  listScroll: {
    maxHeight: 46 * 4,
  },
  issue: {
    height: 46,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    paddingHorizontal: 14,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  box: {
    width: 18,
    height: 18,
    borderRadius: 4,
    borderWidth: 1.5,
    borderColor: theme.colors.foregroundMuted,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  boxChecked: {
    backgroundColor: theme.colors.accent,
    borderColor: theme.colors.accent,
  },
  number: {
    width: 40,
    flexShrink: 0,
    fontSize: 12.5,
    color: theme.colors.foregroundMuted,
    fontVariant: ["tabular-nums"],
  },
  issueTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 13.5,
    color: theme.colors.foreground,
  },
  labels: {
    flexDirection: "row",
    gap: 6,
    flexShrink: 0,
  },
  chip: {
    height: 20,
    paddingHorizontal: 7,
    borderRadius: 6,
    backgroundColor: theme.colors.surfaceCardHover,
    justifyContent: "center",
  },
  chipText: {
    fontSize: 11,
    color: theme.colors.foregroundSecondary,
  },
  message: {
    paddingHorizontal: 14,
    paddingBottom: 14,
    fontSize: 13,
    lineHeight: 19,
    color: theme.colors.foregroundSecondary,
  },
  options: {
    gap: 10,
  },
  optionsTitle: {
    fontSize: 13,
    fontWeight: WEIGHT_MEDIUM,
    color: theme.colors.foregroundSecondary,
  },
  footer: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  signIn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexShrink: 1,
  },
  signInText: {
    fontSize: 13,
    color: theme.colors.accent,
  },
  spacer: {
    flex: 1,
  },
}));
