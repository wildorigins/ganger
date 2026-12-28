import { Check, CircleHelp, MoreHorizontal, Plus } from "lucide-react-native";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { AdaptiveModalSheet } from "@/components/adaptive-modal-sheet";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { PressHighlight } from "@/components/ui/press-highlight";
import { SelectField, type SelectFieldOption } from "@/components/ui/select-field";
import { useToast } from "@/contexts/toast-api-context";
import { useProjects } from "@/hooks/use-projects";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { getHostRuntimeStore } from "@/runtime/host-runtime";
import { ShellTextInput } from "@/shell/shell-text-input";
import { describeAfter } from "@/board/board-model";
import { usePlannedJobsStore, type WaitingJob } from "@/board/planned-jobs-store";
import { useJobRoles } from "@/board/use-job-roles";
import { useRunnerPolicy } from "@/board/start-job";
import {
  newJobKey,
  removePlanJob,
  runPlanner,
  singleJobPlan,
  type PlanDraft,
  type PlanDraftJob,
} from "@/board/planner";
import type { Theme } from "@/styles/theme";
import { agentName } from "@/connections/agent-name";
import { isWeb } from "@/constants/platform";

interface PlannerProject {
  key: string;
  name: string;
  serverId: string;
  projectId: string;
  repoRoot: string;
}

const DEFAULT_REVIEWER = "codex";

const ThemedCheck = withUnistyles(Check);
const ThemedPlus = withUnistyles(Plus);
const ThemedHelp = withUnistyles(CircleHelp);
const ThemedMore = withUnistyles(MoreHorizontal);
const accentMapping = (theme: Theme) => ({ color: theme.colors.accent });
const accentForegroundMapping = (theme: Theme) => ({ color: theme.colors.accentForeground });
const secondaryMapping = (theme: Theme) => ({ color: theme.colors.foregroundSecondary });

function usePlannerProjects(): PlannerProject[] {
  const { projects } = useProjects();
  return useMemo(
    () =>
      projects.flatMap((project) => {
        const host = project.hosts.find((entry) => entry.isOnline) ?? project.hosts[0];
        if (!host) return [];
        return [
          {
            key: project.viewKey,
            name: project.projectCustomName || project.projectName,
            serverId: host.serverId,
            projectId: host.projectId,
            repoRoot: host.repoRoot,
          },
        ];
      }),
    [projects],
  );
}

function useProviderOptions(serverId: string | null): SelectFieldOption<string>[] {
  const { entries } = useProvidersSnapshot(serverId);
  return useMemo(
    () =>
      (entries ?? [])
        .filter((entry) => entry.enabled !== false && entry.status !== "unavailable")
        .map((entry) => ({
          id: entry.provider,
          value: entry.provider,
          label: agentName(entry),
        })),
    [entries],
  );
}

function pickAvailable(
  options: SelectFieldOption<string>[],
  provider: string | undefined,
): string | null {
  return provider && options.some((option) => option.value === provider) ? provider : null;
}

function labelFor(options: SelectFieldOption<string>[], value: string | null) {
  if (!value) return null;
  return { label: options.find((option) => option.value === value)?.label ?? value };
}

const CHECKED = { checked: true } as const;
const UNCHECKED = { checked: false } as const;

function Checkbox({
  checked,
  label,
  onChange,
}: {
  checked: boolean;
  label: string;
  onChange: (checked: boolean) => void;
}) {
  const toggle = useCallback(() => onChange(!checked), [checked, onChange]);
  return (
    <PressHighlight
      accessibilityRole="checkbox"
      accessibilityState={checked ? CHECKED : UNCHECKED}
      onPress={toggle}
      style={styles.checkboxRow}
    >
      <View style={[styles.checkbox, checked && styles.checkboxChecked]}>
        {checked ? (
          <ThemedCheck size={13} strokeWidth={3} uniProps={accentForegroundMapping} />
        ) : null}
      </View>
      <Text style={styles.checkboxLabel}>{label}</Text>
    </PressHighlight>
  );
}

const JobRow = memo(function JobRow({
  job,
  index,
  providerOptions,
  onChange,
  onRemove,
}: {
  job: PlanDraftJob;
  index: number;
  providerOptions: SelectFieldOption<string>[];
  onChange: (index: number, job: PlanDraftJob) => void;
  onRemove: (index: number) => void;
}) {
  const { t } = useTranslation();
  const number = index + 1;
  const after = describeAfter(job.after);
  const setTitle = useCallback(
    (title: string) => onChange(index, { ...job, title }),
    [index, job, onChange],
  );
  const setDescription = useCallback(
    (description: string) => onChange(index, { ...job, description }),
    [index, job, onChange],
  );
  const setProvider = useCallback(
    (provider: string) => onChange(index, { ...job, provider }),
    [index, job, onChange],
  );
  const remove = useCallback(() => onRemove(index), [index, onRemove]);
  const providerDisplay = useMemo(
    () => labelFor(providerOptions, job.provider),
    [job.provider, providerOptions],
  );
  return (
    <View style={styles.jobRow} testID="planner-job">
      <View style={styles.jobNumber}>
        <Text style={styles.jobNumberText}>{index + 1}</Text>
      </View>
      <View style={styles.jobText}>
        <View style={styles.jobTitleRow}>
          <ShellTextInput
            initialValue={job.title}
            onChangeText={setTitle}
            accessibilityLabel={t("board.planner.jobNameLabel", { number })}
            style={styles.jobTitle}
            placeholder={t("board.planner.jobName")}
          />
          {after ? (
            <View style={styles.afterChip}>
              <Text style={styles.afterChipText}>
                {t(`board.planner.after${after.form}`, after.values)}
              </Text>
            </View>
          ) : null}
        </View>
        <ShellTextInput
          initialValue={job.description}
          onChangeText={setDescription}
          accessibilityLabel={t("board.planner.jobDescriptionLabel", { number })}
          style={styles.jobDescription}
          placeholder={t("board.planner.jobDescription")}
        />
      </View>
      <View style={styles.jobProvider}>
        <SelectField
          label={t("board.planner.agent")}
          field={false}
          size="sm"
          value={job.provider}
          selectedDisplay={providerDisplay}
          options={providerOptions}
          onChange={setProvider}
          placeholder={t("board.planner.agent")}
          emptyText={t("board.planner.noAgents")}
        />
      </View>
      <DropdownMenu>
        <DropdownMenuTrigger
          accessibilityLabel={t("board.planner.more", { number })}
          style={styles.more}
        >
          <ThemedMore size={18} uniProps={secondaryMapping} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={remove}>{t("board.planner.removeJob")}</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </View>
  );
});

function PlannerFooter({
  planning,
  canPlan,
  canStart,
  jobCount,
  onHelp,
  onCancel,
  onPlan,
  onStart,
}: {
  planning: boolean;
  canPlan: boolean;
  canStart: boolean;
  jobCount: number;
  onHelp: () => void;
  onCancel: () => void;
  onPlan: () => void;
  onStart: () => void;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.footer}>
      <PressHighlight accessibilityRole="button" onPress={onHelp} style={styles.helpLink}>
        <ThemedHelp size={14} uniProps={accentMapping} />
        <Text style={styles.helpLinkText}>{t("board.planner.howItWorks")}</Text>
      </PressHighlight>
      <View style={styles.footerSpacer} />
      <Button variant="outline" onPress={onCancel}>
        {t("board.planner.cancel")}
      </Button>
      <Button variant="secondary" onPress={onPlan} disabled={planning || !canPlan}>
        {t(planning ? "board.planner.planning" : "board.planner.planAgain")}
      </Button>
      <Button variant="default" onPress={onStart} disabled={!canStart} testID="planner-start">
        {t(jobCount === 1 ? "board.planner.startOne" : "board.planner.startMany", {
          count: jobCount,
        })}
      </Button>
    </View>
  );
}

function PlanOptions({
  ownWorkspace,
  setOwnWorkspace,
  review,
  setReview,
  reviewerLabel,
  ignoreSlots,
  setIgnoreSlots,
  showHelp,
  slots,
}: {
  ownWorkspace: boolean;
  setOwnWorkspace: (value: boolean) => void;
  review: boolean;
  setReview: (value: boolean) => void;
  reviewerLabel: string | null;
  ignoreSlots: boolean;
  setIgnoreSlots: (value: boolean) => void;
  showHelp: boolean;
  slots: number;
}) {
  const { t } = useTranslation();
  return (
    <View style={styles.options}>
      <Checkbox
        checked={ownWorkspace}
        onChange={setOwnWorkspace}
        label={t("board.planner.ownWorkspace")}
      />
      {reviewerLabel ? (
        <Checkbox
          checked={review}
          onChange={setReview}
          label={t("board.planner.review", { agent: reviewerLabel })}
        />
      ) : null}
      <Checkbox
        checked={ignoreSlots}
        onChange={setIgnoreSlots}
        label={t("board.planner.ignoreSlots", { count: slots })}
      />
      {showHelp ? (
        <Text style={styles.help}>{t("board.planner.help", { count: slots })}</Text>
      ) : null}
    </View>
  );
}

function buildWaitingJobs(input: {
  plan: PlanDraft;
  jobs: PlanDraftJob[];
  project: PlannerProject;
  goal: string;
  reviewer: { provider: string; label: string } | null;
  ownWorkspace: boolean;
  ignoreSlots: boolean;
}): WaitingJob[] {
  const planId = newJobKey();
  const createdAt = new Date().toISOString();
  const count = input.jobs.length;
  return input.jobs.map((job, index) => ({
    id: `${planId}-${index + 1}`,
    planId,
    planTitle: input.plan.title,
    serverId: input.project.serverId,
    projectKey: input.project.key,
    projectName: input.project.name,
    title: job.title.trim(),
    part: index + 1,
    parts: count,
    after: job.after,
    createdAt,
    projectId: input.project.projectId,
    repoRoot: input.project.repoRoot,
    provider: job.provider,
    prompt: `${job.title.trim()}\n\n${job.description.trim() || input.goal}\n\nThis is part ${index + 1} of ${count} of "${input.plan.title}". The goal: ${input.goal}`,
    ownWorkspace: input.ownWorkspace,
    ignoreSlots: input.ignoreSlots,
    ...(input.reviewer ? { reviewer: input.reviewer.provider } : {}),
  }));
}

/** Runs the planner for a goal and keeps its latest answer, ignoring replies to older runs. */
function usePlanRun(
  project: PlannerProject | null,
  plannedBy: string | null,
  worker: string | null,
  goal: string,
) {
  const toast = useToast();
  const { t } = useTranslation();
  const [plan, setPlan] = useState<PlanDraft | null>(null);
  const [planning, setPlanning] = useState(false);
  const runId = useRef(0);
  const planNow = useCallback(async () => {
    const trimmed = goal.trim();
    const client = project ? getHostRuntimeStore().getClient(project.serverId) : null;
    if (!project || !plannedBy || !trimmed || !client) return;
    runId.current += 1;
    const run = runId.current;
    setPlanning(true);
    let draft: PlanDraft | null = null;
    try {
      draft = await runPlanner(client, {
        goal: trimmed,
        provider: plannedBy,
        jobProvider: worker ?? plannedBy,
        cwd: project.repoRoot,
      });
      if (!draft) toast.error(t("board.planner.noPlan"));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t("board.planner.failed"));
    }
    if (run !== runId.current) return;
    setPlan(draft ?? singleJobPlan(trimmed, worker ?? plannedBy));
    setPlanning(false);
  }, [goal, plannedBy, project, t, toast, worker]);

  // Planning starts as soon as there is a goal, a project and an agent to plan with.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !project || !plannedBy || !goal.trim()) return;
    started.current = true;
    void planNow();
  }, [goal, planNow, plannedBy, project]);

  return { plan, setPlan, planning, planNow };
}

/** The agents that plan, do and review the jobs: the roles set under Connections, when available. */
function usePlannerAgents(serverId: string | null, providerOptions: SelectFieldOption<string>[]) {
  const roles = useJobRoles(serverId);
  const [plannerProvider, setPlannerProvider] = useState<string | null>(null);
  const plannedBy =
    plannerProvider ??
    pickAvailable(providerOptions, roles.planner?.provider) ??
    providerOptions[0]?.value ??
    null;
  const worker = pickAvailable(providerOptions, roles.worker?.provider) ?? plannedBy;
  const reviewerProvider = pickAvailable(
    providerOptions,
    roles.reviewer?.provider ?? DEFAULT_REVIEWER,
  );
  const reviewer = useMemo(
    () =>
      reviewerProvider
        ? {
            provider: reviewerProvider,
            label: labelFor(providerOptions, reviewerProvider)?.label ?? "",
          }
        : null,
    [providerOptions, reviewerProvider],
  );
  return { plannedBy, setPlannerProvider, worker, reviewer };
}

export function PlannerSheet({
  initialGoal,
  projectName,
  onClose,
}: {
  initialGoal: string;
  projectName: string | null;
  onClose: (started: boolean) => void;
}) {
  const { t } = useTranslation();
  const sheetHeader = useMemo(() => ({ title: t("board.planner.title") }), [t]);
  const projects = usePlannerProjects();
  const [goal, setGoal] = useState(initialGoal);
  const [projectKey, setProjectKey] = useState<string | null>(null);
  const project =
    projects.find((entry) => entry.key === projectKey) ??
    projects.find((entry) => entry.name === projectName) ??
    projects[0] ??
    null;
  const providerOptions = useProviderOptions(project?.serverId ?? null);
  const { plannedBy, setPlannerProvider, worker, reviewer } = usePlannerAgents(
    project?.serverId ?? null,
    providerOptions,
  );
  const { plan, setPlan, planning, planNow } = usePlanRun(project, plannedBy, worker, goal);
  const [ownWorkspace, setOwnWorkspace] = useState(true);
  const [review, setReview] = useState(true);
  const [ignoreSlots, setIgnoreSlots] = useState(false);
  const slots = useRunnerPolicy(project?.serverId ?? null).maxRunning;
  const [showHelp, setShowHelp] = useState(false);
  const addJobs = usePlannedJobsStore((state) => state.addJobs);

  const updateJob = useCallback(
    (index: number, job: PlanDraftJob) =>
      setPlan((current) =>
        current
          ? {
              title: current.title,
              jobs: current.jobs.map((entry, i) => (i === index ? job : entry)),
            }
          : current,
      ),
    [setPlan],
  );
  const removeJob = useCallback(
    (index: number) => setPlan((current) => (current ? removePlanJob(current, index) : current)),
    [setPlan],
  );
  const addJob = useCallback(() => {
    const provider = worker ?? plannedBy;
    if (!provider) return;
    const job = { key: newJobKey(), title: "", description: "", after: [], provider };
    setPlan((current) => ({
      title: current?.title ?? (goal.trim() || "New plan"),
      jobs: [...(current?.jobs ?? []), job],
    }));
  }, [goal, plannedBy, setPlan, worker]);

  const jobs = useMemo(() => plan?.jobs.filter((job) => job.title.trim()) ?? [], [plan]);
  const start = useCallback(() => {
    if (!plan || !project || jobs.length === 0) return;
    addJobs(
      buildWaitingJobs({
        plan,
        jobs,
        project,
        goal: goal.trim(),
        reviewer: review ? reviewer : null,
        ownWorkspace,
        ignoreSlots,
      }),
    );
    onClose(true);
  }, [addJobs, goal, ignoreSlots, jobs, onClose, ownWorkspace, plan, project, review, reviewer]);
  const cancel = useCallback(() => onClose(false), [onClose]);
  const toggleHelp = useCallback(() => setShowHelp((value) => !value), []);
  const planAgain = useCallback(() => void planNow(), [planNow]);

  const projectOptions = useMemo(
    () => projects.map((entry) => ({ id: entry.key, value: entry.key, label: entry.name })),
    [projects],
  );
  const projectDisplay = useMemo(() => (project ? { label: project.name } : null), [project]);
  const plannedByDisplay = useMemo(
    () => labelFor(providerOptions, plannedBy),
    [plannedBy, providerOptions],
  );
  const footer = useMemo(
    () => (
      <PlannerFooter
        planning={planning}
        canPlan={goal.trim().length > 0}
        canStart={!planning && jobs.length > 0}
        jobCount={jobs.length}
        onHelp={toggleHelp}
        onCancel={cancel}
        onPlan={planAgain}
        onStart={start}
      />
    ),
    [cancel, goal, jobs.length, planAgain, planning, start, toggleHelp],
  );
  const heading =
    planning && !plan
      ? t("board.planner.planning")
      : t(jobs.length === 1 ? "board.planner.planOne" : "board.planner.planMany", {
          count: jobs.length,
        });

  return (
    <AdaptiveModalSheet
      visible
      header={sheetHeader}
      onClose={cancel}
      desktopMaxWidth={760}
      footer={footer}
      testID="planner-sheet"
    >
      <View style={styles.body}>
        <View style={styles.fieldRow}>
          <Text style={styles.fieldLabel}>{t("board.planner.goal")}</Text>
          <ShellTextInput
            initialValue={initialGoal}
            onChangeText={setGoal}
            multiline
            accessibilityLabel={t("board.planner.goal")}
            placeholder={t("board.planner.goalPlaceholder")}
            style={styles.goalInput}
          />
        </View>
        <View style={styles.fieldRow}>
          <Text style={styles.fieldLabel}>{t("board.planner.project")}</Text>
          <View style={styles.select}>
            <SelectField
              label={t("board.planner.project")}
              field={false}
              value={project?.key ?? null}
              selectedDisplay={projectDisplay}
              options={projectOptions}
              onChange={setProjectKey}
              placeholder={t("board.planner.projectPlaceholder")}
              emptyText={t("board.planner.noProjects")}
            />
          </View>
          <Text style={styles.inlineLabel}>{t("board.planner.plannedBy")}</Text>
          <View style={styles.plannedBySelect}>
            <SelectField
              label={t("board.planner.plannedBy")}
              field={false}
              value={plannedBy}
              selectedDisplay={plannedByDisplay}
              options={providerOptions}
              onChange={setPlannerProvider}
              placeholder={t("board.planner.agentPlaceholder")}
              emptyText={t("board.planner.noAgents")}
            />
          </View>
        </View>
        <Text style={styles.planHeading}>{heading}</Text>
        <View style={styles.jobs}>
          {plan?.jobs.map((job, index) => (
            <JobRow
              key={job.key}
              job={job}
              index={index}
              providerOptions={providerOptions}
              onChange={updateJob}
              onRemove={removeJob}
            />
          ))}
        </View>
        <PressHighlight accessibilityRole="button" onPress={addJob} style={styles.addJob}>
          <ThemedPlus size={14} strokeWidth={2} uniProps={accentMapping} />
          <Text style={styles.addJobText}>{t("board.planner.addJob")}</Text>
        </PressHighlight>
        <PlanOptions
          ownWorkspace={ownWorkspace}
          setOwnWorkspace={setOwnWorkspace}
          review={review}
          setReview={setReview}
          reviewerLabel={reviewer?.label ?? null}
          ignoreSlots={ignoreSlots}
          setIgnoreSlots={setIgnoreSlots}
          showHelp={showHelp}
          slots={slots}
        />
      </View>
    </AdaptiveModalSheet>
  );
}

const styles = StyleSheet.create((theme) => ({
  body: {
    gap: theme.spacing[3.5],
  },
  fieldRow: {
    flexWrap: "wrap",
    flexDirection: "row",
    alignItems: "flex-start",
    gap: theme.spacing[3],
  },
  fieldLabel: {
    width: { xs: "100%", md: 108 },
    paddingTop: theme.spacing[2],
    fontSize: 13 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  inlineLabel: {
    paddingTop: theme.spacing[2],
    paddingLeft: { xs: 0, md: theme.spacing[4] },
    width: { xs: "100%", md: "auto" },
    fontSize: 13 * theme.textScale,
    color: theme.colors.foregroundSecondary,
  },
  select: {
    width: { xs: "100%", md: 190 },
  },
  plannedBySelect: {
    width: { xs: "100%", md: 170 },
  },
  goalInput: {
    flex: 1,
    minHeight: 64,
    paddingHorizontal: 10,
    paddingVertical: theme.spacing[2],
    borderRadius: theme.borderRadius.md,
    borderWidth: 1,
    borderColor: theme.colors.borderField,
    borderBottomWidth: 2,
    borderBottomColor: theme.colors.accent,
    backgroundColor: theme.colors.surfaceField,
    fontSize: 13.5 * theme.textScale,
    lineHeight: 20,
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.ui,
  },
  planHeading: {
    paddingTop: theme.spacing[1.5],
    fontSize: 13 * theme.textScale,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foregroundSecondary,
  },
  jobs: {
    gap: theme.spacing[2],
  },
  jobRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
    paddingVertical: 10,
    paddingHorizontal: theme.spacing[3],
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.border,
    backgroundColor: theme.colors.surfaceCard,
  },
  jobNumber: {
    width: 24,
    height: 24,
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.surfaceCardHover,
    alignItems: "center",
    justifyContent: "center",
  },
  jobNumberText: {
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  jobText: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  jobTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  jobTitle: {
    flexShrink: 1,
    minWidth: 120,
    // A text field is a fixed 20 characters wide on the web, which cut titles short; this sizes
    // it to its title so the After chip follows the words, as on the board.
    ...(isWeb ? ({ fieldSizing: "content", maxWidth: "100%" } as object) : null),
    fontSize: 13.5 * theme.textScale,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.ui,
  },
  jobDescription: {
    fontSize: 12.5 * theme.textScale,
    color: theme.colors.foregroundSecondary,
    fontFamily: theme.fontFamily.ui,
  },
  afterChip: {
    height: 20,
    justifyContent: "center",
    paddingHorizontal: theme.spacing[2],
    borderRadius: theme.borderRadius.md,
    backgroundColor: theme.colors.surfaceCardHover,
  },
  afterChipText: {
    fontSize: 11 * theme.textScale,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foregroundSecondary,
  },
  jobProvider: {
    width: { xs: 112, md: 136 },
  },
  more: {
    width: 30,
    height: 30,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: theme.borderRadius.md,
  },
  addJob: {
    flexDirection: "row",
    alignItems: "center",
    alignSelf: "flex-start",
    gap: theme.spacing[1.5],
    paddingHorizontal: theme.spacing[3],
    paddingVertical: theme.spacing[1],
  },
  addJobText: {
    fontSize: 13 * theme.textScale,
    color: theme.colors.accent,
  },
  options: {
    gap: 10,
    paddingTop: theme.spacing[1],
  },
  checkboxRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3],
  },
  checkbox: {
    width: 18,
    height: 18,
    borderRadius: theme.borderRadius.base,
    borderWidth: 1.5,
    borderColor: theme.colors.foregroundMuted,
    alignItems: "center",
    justifyContent: "center",
  },
  checkboxChecked: {
    backgroundColor: theme.colors.accent,
    borderColor: theme.colors.accent,
  },
  checkboxLabel: {
    flex: 1,
    fontSize: 13 * theme.textScale,
    color: theme.colors.foreground,
  },
  help: {
    fontSize: theme.fontSize.sm,
    lineHeight: 18,
    color: theme.colors.foregroundSecondary,
  },
  footer: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  footerSpacer: {
    flex: 1,
  },
  helpLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[1.5],
  },
  helpLinkText: {
    fontSize: 13 * theme.textScale,
    color: theme.colors.accent,
  },
}));
