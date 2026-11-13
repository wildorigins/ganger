import { Check, CircleHelp, MoreHorizontal, Plus } from "lucide-react-native";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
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
import {
  newJobKey,
  removePlanJob,
  runPlanner,
  singleJobPlan,
  type PlanDraft,
  type PlanDraftJob,
} from "@/board/planner";
import type { Theme } from "@/styles/theme";

interface PlannerProject {
  key: string;
  name: string;
  serverId: string;
  projectId: string;
  repoRoot: string;
}

const REVIEWER_PROVIDER = "codex";
const SHEET_HEADER = { title: "New jobs from a goal" };
const REVIEW_NOTE =
  "\n\nWhen the work is done and the checks pass, use Ganger's tools to start a Codex agent that reviews your changes, then fix what it finds.";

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
          label: entry.label ?? entry.provider,
        })),
    [entries],
  );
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
            accessibilityLabel={`Job ${index + 1} name`}
            style={styles.jobTitle}
            placeholder="Job name"
          />
          {job.after.length > 0 ? (
            <View style={styles.afterChip}>
              <Text style={styles.afterChipText}>
                {`After ${describeAfter(job.after).replace(/^parts? /, "")}`}
              </Text>
            </View>
          ) : null}
        </View>
        <ShellTextInput
          initialValue={job.description}
          onChangeText={setDescription}
          accessibilityLabel={`Job ${index + 1} description`}
          style={styles.jobDescription}
          placeholder="What this job does"
        />
      </View>
      <View style={styles.jobProvider}>
        <SelectField
          label="Agent"
          field={false}
          size="sm"
          value={job.provider}
          selectedDisplay={providerDisplay}
          options={providerOptions}
          onChange={setProvider}
          placeholder="Agent"
          emptyText="No agents connected"
        />
      </View>
      <DropdownMenu>
        <DropdownMenuTrigger accessibilityLabel={`More for job ${index + 1}`} style={styles.more}>
          <ThemedMore size={16} uniProps={secondaryMapping} />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onSelect={remove}>Remove job</DropdownMenuItem>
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
  return (
    <View style={styles.footer}>
      <PressHighlight accessibilityRole="button" onPress={onHelp} style={styles.helpLink}>
        <ThemedHelp size={14} uniProps={accentMapping} />
        <Text style={styles.helpLinkText}>How planning works</Text>
      </PressHighlight>
      <View style={styles.footerSpacer} />
      <Button variant="outline" onPress={onCancel}>
        Cancel
      </Button>
      <Button variant="secondary" onPress={onPlan} disabled={planning || !canPlan}>
        {planning ? "Planning..." : "Plan again"}
      </Button>
      <Button variant="default" onPress={onStart} disabled={!canStart} testID="planner-start">
        {`Start ${jobCount} ${jobCount === 1 ? "job" : "jobs"}`}
      </Button>
    </View>
  );
}

function PlanOptions({
  ownWorkspace,
  setOwnWorkspace,
  review,
  setReview,
  canReview,
  ignoreSlots,
  setIgnoreSlots,
  showHelp,
}: {
  ownWorkspace: boolean;
  setOwnWorkspace: (value: boolean) => void;
  review: boolean;
  setReview: (value: boolean) => void;
  canReview: boolean;
  ignoreSlots: boolean;
  setIgnoreSlots: (value: boolean) => void;
  showHelp: boolean;
}) {
  return (
    <View style={styles.options}>
      <Checkbox
        checked={ownWorkspace}
        onChange={setOwnWorkspace}
        label="Give each job its own branch and folder, so agents never touch each other's work"
      />
      {canReview ? (
        <Checkbox
          checked={review}
          onChange={setReview}
          label="Have Codex review every job before it reaches Review"
        />
      ) : null}
      <Checkbox
        checked={ignoreSlots}
        onChange={setIgnoreSlots}
        label="Start jobs that don't wait on others straight away, even past the 3-slot limit"
      />
      {showHelp ? (
        <Text style={styles.help}>
          The agent you pick reads the project and splits the goal into jobs. Nothing starts until
          you press Start. Jobs that wait on others start when those finish, three at a time.
        </Text>
      ) : null}
    </View>
  );
}

function buildWaitingJobs(input: {
  plan: PlanDraft;
  jobs: PlanDraftJob[];
  project: PlannerProject;
  goal: string;
  review: boolean;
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
    prompt: `${job.title.trim()}\n\n${job.description.trim() || input.goal}\n\nThis is part ${index + 1} of ${count} of "${input.plan.title}". The goal: ${input.goal}${input.review ? REVIEW_NOTE : ""}`,
    ownWorkspace: input.ownWorkspace,
    ignoreSlots: input.ignoreSlots,
  }));
}

/** Runs the planner for a goal and keeps its latest answer, ignoring replies to older runs. */
function usePlanRun(project: PlannerProject | null, plannedBy: string | null, goal: string) {
  const toast = useToast();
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
        cwd: project.repoRoot,
      });
      if (!draft) toast.error("The planner did not return a plan, so this is one job for now");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to plan");
    }
    if (run !== runId.current) return;
    setPlan(draft ?? singleJobPlan(trimmed, plannedBy));
    setPlanning(false);
  }, [goal, plannedBy, project, toast]);

  // Planning starts as soon as there is a goal, a project and an agent to plan with.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !project || !plannedBy || !goal.trim()) return;
    started.current = true;
    void planNow();
  }, [goal, planNow, plannedBy, project]);

  return { plan, setPlan, planning, planNow };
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
  const projects = usePlannerProjects();
  const [goal, setGoal] = useState(initialGoal);
  const [projectKey, setProjectKey] = useState<string | null>(null);
  const project =
    projects.find((entry) => entry.key === projectKey) ??
    projects.find((entry) => entry.name === projectName) ??
    projects[0] ??
    null;
  const providerOptions = useProviderOptions(project?.serverId ?? null);
  const [plannerProvider, setPlannerProvider] = useState<string | null>(null);
  const plannedBy = plannerProvider ?? providerOptions[0]?.value ?? null;
  const { plan, setPlan, planning, planNow } = usePlanRun(project, plannedBy, goal);
  const [ownWorkspace, setOwnWorkspace] = useState(true);
  const [review, setReview] = useState(true);
  const [ignoreSlots, setIgnoreSlots] = useState(false);
  const [showHelp, setShowHelp] = useState(false);
  const addJobs = usePlannedJobsStore((state) => state.addJobs);
  const canReview = providerOptions.some((option) => option.value === REVIEWER_PROVIDER);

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
    if (!plannedBy) return;
    const job = { key: newJobKey(), title: "", description: "", after: [], provider: plannedBy };
    setPlan((current) => ({
      title: current?.title ?? (goal.trim() || "New plan"),
      jobs: [...(current?.jobs ?? []), job],
    }));
  }, [goal, plannedBy, setPlan]);

  const jobs = useMemo(() => plan?.jobs.filter((job) => job.title.trim()) ?? [], [plan]);
  const start = useCallback(() => {
    if (!plan || !project || jobs.length === 0) return;
    addJobs(
      buildWaitingJobs({
        plan,
        jobs,
        project,
        goal: goal.trim(),
        review: review && canReview,
        ownWorkspace,
        ignoreSlots,
      }),
    );
    onClose(true);
  }, [addJobs, canReview, goal, ignoreSlots, jobs, onClose, ownWorkspace, plan, project, review]);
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
      ? "Planning..."
      : `The plan: ${jobs.length} ${jobs.length === 1 ? "job" : "jobs"}`;

  return (
    <AdaptiveModalSheet
      visible
      header={SHEET_HEADER}
      onClose={cancel}
      desktopMaxWidth={760}
      footer={footer}
      testID="planner-sheet"
    >
      <View style={styles.body}>
        <View style={styles.fieldRow}>
          <Text style={styles.fieldLabel}>Goal</Text>
          <ShellTextInput
            initialValue={initialGoal}
            onChangeText={setGoal}
            multiline
            accessibilityLabel="Goal"
            placeholder="Describe a goal"
            style={styles.goalInput}
          />
        </View>
        <View style={styles.fieldRow}>
          <Text style={styles.fieldLabel}>Project</Text>
          <View style={styles.select}>
            <SelectField
              label="Project"
              field={false}
              value={project?.key ?? null}
              selectedDisplay={projectDisplay}
              options={projectOptions}
              onChange={setProjectKey}
              placeholder="Choose a project"
              emptyText="No projects yet"
            />
          </View>
          <Text style={styles.inlineLabel}>Planned by</Text>
          <View style={styles.select}>
            <SelectField
              label="Planned by"
              field={false}
              value={plannedBy}
              selectedDisplay={plannedByDisplay}
              options={providerOptions}
              onChange={setPlannerProvider}
              placeholder="Choose an agent"
              emptyText="No agents connected"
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
          <Text style={styles.addJobText}>Add a job</Text>
        </PressHighlight>
        <PlanOptions
          ownWorkspace={ownWorkspace}
          setOwnWorkspace={setOwnWorkspace}
          review={review}
          setReview={setReview}
          canReview={canReview}
          ignoreSlots={ignoreSlots}
          setIgnoreSlots={setIgnoreSlots}
          showHelp={showHelp}
        />
      </View>
    </AdaptiveModalSheet>
  );
}

const styles = StyleSheet.create((theme) => ({
  body: {
    gap: theme.spacing[4],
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
    fontSize: 13,
    color: theme.colors.foregroundSecondary,
  },
  inlineLabel: {
    paddingTop: theme.spacing[2],
    paddingLeft: { xs: 0, md: theme.spacing[4] },
    width: { xs: "100%", md: "auto" },
    fontSize: 13,
    color: theme.colors.foregroundSecondary,
  },
  select: {
    width: { xs: "100%", md: 190 },
  },
  goalInput: {
    flex: 1,
    minHeight: 62,
    paddingHorizontal: 10,
    paddingVertical: theme.spacing[2],
    borderRadius: theme.borderRadius.lg,
    borderWidth: 1,
    borderColor: theme.colors.border,
    borderBottomColor: theme.colors.accent,
    backgroundColor: theme.colors.surface2,
    fontSize: 13.5,
    lineHeight: 20,
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.ui,
  },
  planHeading: {
    fontSize: 13,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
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
    backgroundColor: theme.colors.surface1,
  },
  jobNumber: {
    width: 24,
    height: 24,
    borderRadius: theme.borderRadius.full,
    backgroundColor: theme.colors.surface3,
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
    gap: 2,
  },
  jobTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  jobTitle: {
    flexShrink: 1,
    minWidth: 120,
    fontSize: 13.5,
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
    fontFamily: theme.fontFamily.ui,
  },
  jobDescription: {
    fontSize: theme.fontSize.sm,
    color: theme.colors.foregroundSecondary,
    fontFamily: theme.fontFamily.ui,
  },
  afterChip: {
    paddingHorizontal: theme.spacing[2],
    paddingVertical: 2,
    borderRadius: theme.borderRadius.md,
    backgroundColor: theme.colors.surface3,
  },
  afterChipText: {
    fontSize: 11,
    color: theme.colors.foregroundSecondary,
  },
  jobProvider: {
    width: { xs: 112, md: 136 },
  },
  more: {
    width: 28,
    height: 28,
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
    fontSize: 13,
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
    fontSize: 13,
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
    fontSize: 13,
    color: theme.colors.accent,
  },
}));
