import { ExternalLink, Globe } from "lucide-react-native";
import { useCallback, useMemo, useState } from "react";
import { ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { useFetchQuery } from "@/data/query";
import type { GangerJobCheck } from "@ganger/protocol/ganger-config-schema";
import { CompactHeader } from "@/components/headers/compact-header";
import { SelectField } from "@/components/ui/select-field";
import { getIsElectron } from "@/constants/platform";
import { useIsCompactFormFactor } from "@/constants/layout";
import { useToast } from "@/contexts/toast-api-context";
import { useBoard } from "@/board/use-board";
import { useProjects } from "@/hooks/use-projects";
import { CheckRow, PageCard, PageHeader, PillButton, ToggleSwitch } from "@/pages/page-kit";
import { useProjectChoices, type ProjectChoice } from "@/pages/project-options";
import {
  githubRepo,
  readChecks,
  readJobs,
  readPackageScripts,
  readRunCommand,
  readSetupScript,
  shortenHome,
  withChecks,
  withJobs,
  withRunCommand,
  withSetupScript,
} from "@/project-setup/project-config-edit";
import { useProjectSetup } from "@/project-setup/use-project-setup";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { ShellTextInput } from "@/shell/shell-text-input";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import { openDesktopTarget, useDesktopOpenTargets } from "@/workspace/desktop-open-targets";
import type { Theme } from "@/styles/theme";

const ThemedGlobe = withUnistyles(Globe);
const secondaryMapping = (theme: Theme) => ({ color: theme.colors.foregroundSecondary });
const MONO_CHAR_WIDTH = 7.6;

function useOpenFolder(path: string | null) {
  const toast = useToast();
  const { t } = useTranslation();
  const isElectron = getIsElectron();
  const { targets } = useDesktopOpenTargets({ isLocalExecution: isElectron && Boolean(path) });
  const fileManager = targets.find((target) => target.kind === "file-manager");
  const open = useCallback(() => {
    if (!fileManager || !path) return;
    void openDesktopTarget({ editorId: fileManager.id, workspacePath: path }).catch(() =>
      toast.error(t("project.openFolderFailed")),
    );
  }, [fileManager, path, t, toast]);
  return isElectron && fileManager && path ? open : null;
}

/** A code block the user can type in; it saves when it loses focus. */
function CodeField({
  value,
  onSave,
  multiline = false,
  label,
  testID,
  fitContent = false,
  minLines = 1,
}: {
  value: string;
  onSave: (text: string) => void;
  multiline?: boolean;
  label: string;
  testID?: string;
  fitContent?: boolean;
  minLines?: number;
}) {
  const [text, setText] = useState(value);
  const save = useCallback(() => {
    if (text !== value) onSave(text);
  }, [onSave, text, value]);
  const longest = Math.max(...text.split("\n").map((line) => line.length), 12);
  const height = Math.max(text.split("\n").length, minLines) * 20 + 24;
  return (
    <ShellTextInput
      key={value}
      initialValue={value}
      onChangeText={setText}
      onBlur={save}
      multiline={multiline}
      accessibilityLabel={label}
      dataSet={CODE_SURFACE_DATASET}
      style={[
        styles.code,
        multiline && { height },
        fitContent && { width: Math.ceil(longest * MONO_CHAR_WIDTH) + 30 },
      ]}
      testID={testID}
    />
  );
}

function CheckLine({
  check,
  onChange,
}: {
  check: GangerJobCheck;
  onChange: (next: GangerJobCheck) => void;
}) {
  const toggle = useCallback(
    (enabled: boolean) => onChange({ ...check, enabled }),
    [check, onChange],
  );
  const setCommand = useCallback(
    (command: string) => onChange({ ...check, command }),
    [check, onChange],
  );
  const [command, setText] = useState(check.command);
  const save = useCallback(() => {
    if (command.trim() && command !== check.command) setCommand(command.trim());
  }, [check.command, command, setCommand]);
  return (
    <View style={styles.checkLine}>
      <ToggleSwitch
        value={check.enabled !== false}
        onChange={toggle}
        accessibilityLabel={check.name}
        testID={`project-check-${check.name}`}
      />
      <Text numberOfLines={1} style={styles.checkName}>
        {check.name}
      </Text>
      <ShellTextInput
        key={check.command}
        initialValue={check.command}
        onChangeText={setText}
        onBlur={save}
        accessibilityLabel={check.name}
        dataSet={CODE_SURFACE_DATASET}
        style={styles.checkCommand}
      />
    </View>
  );
}

function AgentsCard({
  agents,
  onSave,
}: {
  agents: string;
  onSave: (text: string) => Promise<void>;
}) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(agents);
  const toggle = useCallback(() => {
    if (editing) void onSave(draft);
    else setDraft(agents);
    setEditing((current) => !current);
  }, [agents, draft, editing, onSave]);
  const action = useMemo(
    () => (
      <PillLink
        label={t(editing ? "project.agents.save" : "project.agents.edit")}
        onPress={toggle}
      />
    ),
    [editing, t, toggle],
  );
  return (
    <PageCard
      title={t("project.agents.title")}
      subtitle={t("project.agents.subtitle")}
      action={action}
      testID="project-agents"
    >
      {editing ? (
        <ShellTextInput
          initialValue={agents}
          onChangeText={setDraft}
          multiline
          accessibilityLabel={t("project.agents.title")}
          dataSet={CODE_SURFACE_DATASET}
          style={[styles.code, styles.agents]}
          testID="project-agents-input"
        />
      ) : (
        <Text style={[styles.code, styles.agents]} dataSet={CODE_SURFACE_DATASET}>
          {agents || t("project.agents.empty")}
        </Text>
      )}
    </PageCard>
  );
}

function PillLink({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <Text accessibilityRole="button" onPress={onPress} style={styles.link}>
      {label}
    </Text>
  );
}

function GitHubCard({
  project,
  baseBranch,
  showIssues,
  onBaseBranch,
  onShowIssues,
}: {
  project: ProjectChoice;
  baseBranch: string | null;
  showIssues: boolean;
  onBaseBranch: (branch: string) => void;
  onShowIssues: (value: boolean) => void;
}) {
  const { t } = useTranslation();
  const client = useHostRuntimeClient(project.serverId);
  const { projects } = useProjects();
  const remote = projects
    .flatMap((entry) => entry.hosts)
    .find((host) => host.serverId === project.serverId && host.projectId === project.projectId)
    ?.gitRuntime?.remoteUrl;
  const repo = githubRepo(remote);
  const branches = useFetchQuery({
    queryKey: ["project-branches", project.serverId, project.repoRoot],
    queryFn: async () =>
      (await client!.getBranchSuggestions({ cwd: project.repoRoot, limit: 50 })).branches,
    enabled: Boolean(client),
    dataShape: "value",
    staleTimeMs: 10_000,
  });
  const names = useMemo(() => branches.data ?? [], [branches.data]);
  const current = baseBranch ?? (names.includes("main") ? "main" : (names[0] ?? null));
  const options = useMemo(
    () =>
      names.map((name) => ({
        id: name,
        value: name,
        label: t("project.github.branchFrom", { branch: name }),
      })),
    [names, t],
  );
  const display = useMemo(
    () => (current ? { label: t("project.github.branchFrom", { branch: current }) } : null),
    [current, t],
  );
  return (
    <PageCard title={t("project.github.title")} testID="project-github">
      <View style={styles.githubRow}>
        <ThemedGlobe size={16} strokeWidth={1.8} uniProps={secondaryMapping} />
        <Text numberOfLines={1} style={styles.repo} dataSet={CODE_SURFACE_DATASET}>
          {repo ?? t("project.github.noRemote")}
        </Text>
        <View style={styles.spacer} />
        <View style={styles.branchSelect}>
          <SelectField
            label={t("project.github.branch")}
            field={false}
            value={current}
            selectedDisplay={display}
            options={options}
            onChange={onBaseBranch}
            placeholder={t("project.github.branch")}
            emptyText={t("project.github.noBranches")}
          />
        </View>
      </View>
      <CheckRow
        checked={showIssues}
        onChange={onShowIssues}
        label={t("project.github.showIssues")}
        testID="project-show-issues"
      />
    </PageCard>
  );
}

function SetupBody({ project }: { project: ProjectChoice }) {
  const { t } = useTranslation();
  const setup = useProjectSetup(project);
  const { config, update } = setup;
  const jobs = readJobs(config);
  const checks = readChecks(config, readPackageScripts(setup.packageScripts));

  const saveSetup = useCallback(
    (text: string) => void update((current) => withSetupScript(current, text)),
    [update],
  );
  const saveRun = useCallback(
    (text: string) => void update((current) => withRunCommand(current, text)),
    [update],
  );
  const setOpenPreview = useCallback(
    (openPreview: boolean) => void update((current) => withJobs(current, { openPreview })),
    [update],
  );
  const changeCheck = useCallback(
    (next: GangerJobCheck) =>
      void update((current) =>
        withChecks(
          current,
          readChecks(current, readPackageScripts(setup.packageScripts)).map((check) =>
            check.name === next.name ? next : check,
          ),
        ),
      ),
    [setup.packageScripts, update],
  );
  const setBaseBranch = useCallback(
    (baseBranch: string) => void update((current) => withJobs(current, { baseBranch })),
    [update],
  );
  const setShowIssues = useCallback(
    (showIssues: boolean) => void update((current) => withJobs(current, { showIssues })),
    [update],
  );

  if (setup.loadError) return <Text style={styles.message}>{setup.loadError}</Text>;
  if (!config) return null;
  return (
    <View style={styles.columns}>
      <View style={styles.left}>
        <PageCard title={t("project.setup.title")} subtitle={t("project.setup.subtitle")}>
          <CodeField
            value={readSetupScript(config)}
            onSave={saveSetup}
            multiline
            minLines={3}
            label={t("project.setup.title")}
            testID="project-setup-script"
          />
        </PageCard>
        <PageCard title={t("project.run.title")} subtitle={t("project.run.subtitle")}>
          <CodeField
            value={readRunCommand(config)}
            onSave={saveRun}
            fitContent
            label={t("project.run.title")}
            testID="project-run-command"
          />
          <CheckRow
            checked={jobs.openPreview !== false}
            onChange={setOpenPreview}
            label={t("project.run.openPreview")}
          />
        </PageCard>
        <PageCard title={t("project.checks.title")} subtitle={t("project.checks.subtitle")}>
          {checks.length === 0 ? (
            <Text style={styles.message}>{t("project.checks.none")}</Text>
          ) : (
            checks.map((check) => (
              <CheckLine key={check.name} check={check} onChange={changeCheck} />
            ))
          )}
        </PageCard>
      </View>
      <View style={styles.right}>
        {setup.agentsLoaded ? (
          <AgentsCard agents={setup.agents?.text ?? ""} onSave={setup.saveAgents} />
        ) : null}
        <GitHubCard
          project={project}
          baseBranch={jobs.baseBranch ?? null}
          showIssues={jobs.showIssues !== false}
          onBaseBranch={setBaseBranch}
          onShowIssues={setShowIssues}
        />
        {setup.saveError ? <Text style={styles.error}>{setup.saveError}</Text> : null}
      </View>
    </View>
  );
}

/** Board 19.14: how a project's jobs get ready, run, get checked and start from GitHub. */
export function ProjectSetupScreen({ name }: { name: string }) {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const projects = useProjectChoices();
  const project = projects.find((entry) => entry.name === name) ?? null;
  const board = useBoard();
  const jobCount = board.jobCountByProject.get(name) ?? 0;
  const openFolder = useOpenFolder(project?.repoRoot ?? null);
  const subtitle = project
    ? [
        shortenHome(project.repoRoot),
        t(jobCount === 1 ? "project.usedByOne" : "project.usedByMany", { count: jobCount }),
      ].join(" · ")
    : t("project.notFound");
  const action = useMemo(
    () =>
      openFolder ? (
        <PillButton icon={ExternalLink} label={t("project.openFolder")} onPress={openFolder} />
      ) : null,
    [openFolder, t],
  );
  return (
    <View style={styles.root} testID="project-setup-screen">
      {isCompact ? <CompactHeader navigation="menu" title={name} /> : null}
      <ScrollView
        style={styles.scroll}
        contentContainerStyle={[styles.page, isCompact && styles.pageCompact]}
      >
        <PageHeader title={name} subtitle={subtitle} action={action} showTitle={!isCompact} />
        {project ? <SetupBody key={project.key} project={project} /> : null}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create((theme) => ({
  root: {
    flex: 1,
    minWidth: 0,
    backgroundColor: theme.colors.surface0,
  },
  scroll: {
    flex: 1,
  },
  page: {
    paddingTop: 22,
    paddingHorizontal: 32,
    paddingBottom: 24,
    gap: 16,
  },
  pageCompact: {
    paddingTop: theme.spacing[3],
    paddingHorizontal: theme.spacing[4],
  },
  columns: {
    flexDirection: { xs: "column", md: "row" },
    alignItems: "flex-start",
    gap: 18,
  },
  left: {
    flexGrow: 1.15,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
    gap: 16,
    alignSelf: "stretch",
  },
  right: {
    flexGrow: 1,
    flexShrink: 1,
    flexBasis: 0,
    minWidth: 0,
    gap: 16,
    alignSelf: "stretch",
  },
  code: {
    paddingVertical: 12,
    paddingHorizontal: 14,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceField,
    fontFamily: theme.fontFamily.mono,
    fontSize: 12.5,
    lineHeight: 20,
    color: theme.colors.foreground,
    outlineWidth: 0,
  },
  agents: {
    height: 238,
    textAlignVertical: "top",
  },
  checkLine: {
    height: 32,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
  },
  checkName: {
    width: 80,
    fontSize: 13,
    color: theme.colors.foreground,
  },
  checkCommand: {
    flex: 1,
    minWidth: 0,
    height: 28,
    paddingHorizontal: 0,
    fontFamily: theme.fontFamily.mono,
    fontSize: 12.5,
    color: theme.colors.foregroundSecondary,
    outlineWidth: 0,
  },
  link: {
    height: 28,
    lineHeight: 28,
    paddingHorizontal: 10,
    fontSize: 12.5,
    color: theme.colors.accent,
  },
  githubRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  repo: {
    flexShrink: 1,
    fontFamily: theme.fontFamily.mono,
    fontSize: 12.5,
    color: theme.colors.foreground,
  },
  spacer: {
    flex: 1,
  },
  branchSelect: {
    width: 170,
  },
  message: {
    fontSize: 13,
    color: theme.colors.foregroundMuted,
  },
  error: {
    fontSize: 12.5,
    color: theme.colors.statusDotDanger,
  },
}));
