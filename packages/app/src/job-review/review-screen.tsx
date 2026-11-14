import { router } from "expo-router";
import {
  Check,
  ChevronLeft,
  CornerUpLeft,
  File,
  GitMerge,
  GitPullRequest,
  X,
} from "lucide-react-native";
import { memo, useCallback, useMemo, useState } from "react";
import { useKeyboardActionHandler } from "@/hooks/use-keyboard-action-handler";
import type { KeyboardActionId } from "@/keyboard/keyboard-action-dispatcher";
import { ScrollView, Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import type { ParsedDiffFile } from "@ganger/protocol/messages";
import { Button } from "@/components/ui/button";
import { PressHighlight } from "@/components/ui/press-highlight";
import { useIsCompactFormFactor } from "@/constants/layout";
import { ToneDot, WorkingRing } from "@/board/board-card";
import { boardColumnForAgent } from "@/board/board-model";
import { type Agent } from "@/stores/session-store";
import { useWorkspace } from "@/stores/session-store-hooks";
import { CODE_SURFACE_DATASET } from "@/styles/code-surface";
import type { Theme } from "@/styles/theme";
import { buildBoardRoute } from "@/utils/host-routes";
import { formatJobDuration } from "./format";
import { fileName, type DiffTotals, type ReviewCheck } from "./model";
import { ReviewDiff } from "./review-diff";
import {
  buildJobReviewDraftKey,
  useJobAgent,
  useReviewActions,
  useReviewComments,
  useReviewDiff,
  useReviewInsights,
  type DiffView,
  type ReviewBusy,
  type ReviewerSummary,
} from "./use-review";

// Enough for a paragraph of what changed; the file list stays on screen below it.
const SUMMARY_LINES = 8;
const SELECTED = { selected: true } as const;
const UNSELECTED = { selected: false } as const;
const CHECKED = { checked: true } as const;
const UNCHECKED = { checked: false } as const;

const ThemedFile = withUnistyles(File);
const ThemedCheck = withUnistyles(Check);
const ThemedX = withUnistyles(X);
const ThemedChevron = withUnistyles(ChevronLeft);
const foregroundIcon = (theme: Theme) => ({ color: theme.colors.foreground });
const mutedIcon = (theme: Theme) => ({ color: theme.colors.foregroundMuted });
const successIcon = (theme: Theme) => ({ color: theme.colors.statusDotSuccess });
const dangerIcon = (theme: Theme) => ({ color: theme.colors.statusDotDanger });

function useHover() {
  const [hovered, setHovered] = useState(false);
  const onHoverIn = useCallback(() => setHovered(true), []);
  const onHoverOut = useCallback(() => setHovered(false), []);
  return { hovered, onHoverIn, onHoverOut };
}

function BackButton({ label, onPress }: { label: string; onPress: () => void }) {
  const { hovered, onHoverIn, onHoverOut } = useHover();
  return (
    <PressHighlight
      accessibilityRole="link"
      accessibilityLabel={label}
      onPress={onPress}
      onHoverIn={onHoverIn}
      onHoverOut={onHoverOut}
      style={[styles.backButton, hovered && styles.backButtonHovered]}
    >
      <ThemedChevron size={18} strokeWidth={2} uniProps={foregroundIcon} />
    </PressHighlight>
  );
}

function describeTotals(totals: DiffTotals | null, t: TFunction): string | null {
  if (!totals) return null;
  return t(totals.files === 1 ? "review.job.filesOne" : "review.job.filesMany", {
    count: totals.files,
    additions: totals.additions,
    deletions: totals.deletions,
  });
}

function ReviewHeader({
  agent,
  projectName,
  providerLabel,
  totals,
  branch,
  reviewing,
}: {
  agent: Agent;
  projectName: string | null;
  providerLabel: string;
  totals: DiffTotals | null;
  branch: string | null;
  /** The job's reviewer is still at work, so it is not ready for you yet. */
  reviewing: boolean;
}) {
  const { t } = useTranslation();
  const column = boardColumnForAgent({
    ...agent,
    pendingPermissionCount: agent.pendingPermissions.length,
    serverLabel: "",
  });
  const state =
    reviewing && column.column === "review"
      ? {
          ...column,
          column: "working" as const,
          status: { key: "board.status.reviewing" },
          tone: "running" as const,
        }
      : column;
  const statusText =
    state.column === "review"
      ? t("review.job.readyToReview")
      : t(state.status.key, state.status.values);
  const meta = [
    projectName,
    providerLabel,
    formatJobDuration(agent.createdAt, agent.attentionTimestamp ?? agent.lastActivityAt, t),
    describeTotals(totals, t),
    branch,
  ].filter((part): part is string => Boolean(part));
  const goBack = useCallback(() => router.navigate(buildBoardRoute()), []);
  return (
    <View style={styles.header}>
      <BackButton label={t("review.job.back")} onPress={goBack} />
      <View style={styles.headerText}>
        <View style={styles.titleRow}>
          <Text numberOfLines={1} style={styles.title}>
            {agent.title?.trim() || t("board.newJob")}
          </Text>
          <View style={styles.status}>
            {state.tone === "running" ? <WorkingRing /> : <ToneDot tone={state.tone} />}
            <Text style={styles.statusText}>{statusText}</Text>
          </View>
        </View>
        <Text numberOfLines={1} style={styles.meta}>
          {meta.join(" · ")}
        </Text>
      </View>
    </View>
  );
}

function CheckIcon({ state }: { state: ReviewCheck["state"] }) {
  if (state === "running") return <WorkingRing />;
  if (state === "failed") return <ThemedX size={13} strokeWidth={2.5} uniProps={dangerIcon} />;
  return <ThemedCheck size={13} strokeWidth={2.5} uniProps={successIcon} />;
}

function CheckLine({ state, label }: { state: ReviewCheck["state"]; label: string }) {
  return (
    <View style={styles.checkRow}>
      <CheckIcon state={state} />
      <Text numberOfLines={1} style={styles.checkText}>
        {label}
      </Text>
    </View>
  );
}

function checkLabel(check: ReviewCheck, t: TFunction): string {
  if (check.kind === "project") {
    const name = check.name ?? "";
    return check.passed !== null
      ? t("review.job.checks.namedPassed", { name, count: check.passed })
      : name;
  }
  if (check.kind === "tests" && check.passed !== null) {
    return t("review.job.checks.testsPassed", { count: check.passed });
  }
  return t(`review.job.checks.${check.kind}`);
}

function reviewerLabel(reviewer: ReviewerSummary, t: TFunction): string {
  return reviewer.verdict
    ? t("review.job.checks.reviewerSaid", { reviewer: reviewer.label, verdict: reviewer.verdict })
    : t("review.job.checks.reviewer", { reviewer: reviewer.label });
}

function ChecksBox({
  checks,
  reviewer,
}: {
  checks: readonly ReviewCheck[];
  reviewer: ReviewerSummary | null;
}) {
  const { t } = useTranslation();
  if (checks.length === 0 && !reviewer) return null;
  return (
    <View style={styles.checks}>
      <Text style={styles.sectionLabel}>{t("review.job.checks.title")}</Text>
      {checks.map((check) => (
        <CheckLine
          key={`${check.kind}:${check.name ?? ""}`}
          state={check.state}
          label={checkLabel(check, t)}
        />
      ))}
      {reviewer ? (
        <CheckLine
          state={reviewer.running ? "running" : "passed"}
          label={reviewerLabel(reviewer, t)}
        />
      ) : null}
    </View>
  );
}

const FileRow = memo(function FileRow({
  file,
  selected,
  onSelect,
}: {
  file: ParsedDiffFile;
  selected: boolean;
  onSelect: (path: string) => void;
}) {
  const { hovered, onHoverIn, onHoverOut } = useHover();
  const select = useCallback(() => onSelect(file.path), [file.path, onSelect]);
  return (
    <PressHighlight
      accessibilityRole="tab"
      accessibilityState={selected ? SELECTED : UNSELECTED}
      accessibilityLabel={file.path}
      onPress={select}
      onHoverIn={onHoverIn}
      onHoverOut={onHoverOut}
      style={[styles.fileRow, hovered && styles.fileRowHovered, selected && styles.fileRowSelected]}
      testID="review-file"
    >
      <ThemedFile size={14} strokeWidth={1.75} uniProps={mutedIcon} />
      <Text numberOfLines={1} style={styles.fileName} dataSet={CODE_SURFACE_DATASET}>
        {fileName(file.path)}
      </Text>
      <Text style={styles.fileStat} dataSet={CODE_SURFACE_DATASET}>
        {`+${file.additions} −${file.deletions}`}
      </Text>
    </PressHighlight>
  );
});

function ReviewAside({
  summary,
  files,
  selectedPath,
  onSelect,
  checks,
  reviewer,
  compact,
}: {
  summary: string;
  files: readonly ParsedDiffFile[];
  selectedPath: string | null;
  onSelect: (path: string) => void;
  checks: readonly ReviewCheck[];
  reviewer: ReviewerSummary | null;
  compact: boolean;
}) {
  const { t } = useTranslation();
  return (
    <ScrollView
      style={[styles.aside, compact && styles.asideCompact]}
      contentContainerStyle={styles.asideContent}
    >
      {summary ? (
        <View style={styles.summary}>
          <Text style={styles.sectionLabel}>{t("review.job.whatChanged")}</Text>
          <Text numberOfLines={SUMMARY_LINES} style={styles.summaryText}>
            {summary}
          </Text>
        </View>
      ) : null}
      <View style={styles.fileList} accessibilityRole="tablist">
        {files.map((file) => (
          <FileRow
            key={file.path}
            file={file}
            selected={file.path === selectedPath}
            onSelect={onSelect}
          />
        ))}
      </View>
      <ChecksBox checks={checks} reviewer={reviewer} />
    </ScrollView>
  );
}

function ViewOption({
  id,
  label,
  active,
  onChange,
}: {
  id: DiffView;
  label: string;
  active: boolean;
  onChange: (view: DiffView) => void;
}) {
  const press = useCallback(() => onChange(id), [id, onChange]);
  return (
    <PressHighlight
      accessibilityRole="radio"
      accessibilityState={active ? CHECKED : UNCHECKED}
      onPress={press}
      style={[styles.switchOption, active && styles.switchOptionActive]}
    >
      <Text numberOfLines={1} style={[styles.switchText, active && styles.switchTextActive]}>
        {label}
      </Text>
    </PressHighlight>
  );
}

function ViewSwitch({ value, onChange }: { value: DiffView; onChange: (view: DiffView) => void }) {
  const { t } = useTranslation();
  return (
    <View style={styles.switch} accessibilityRole="radiogroup">
      <ViewOption
        id="changes"
        label={t("review.job.changesOnly")}
        active={value === "changes"}
        onChange={onChange}
      />
      <ViewOption
        id="whole"
        label={t("review.job.wholeFile")}
        active={value === "whole"}
        onChange={onChange}
      />
    </View>
  );
}

function sendBackLabel(count: number, t: TFunction): string {
  if (count === 0) return t("review.job.sendBack");
  return t(count === 1 ? "review.job.sendBackOne" : "review.job.sendBackMany", { count });
}

function readyLabel(count: number, t: TFunction): string {
  if (count === 0) return "";
  return t(count === 1 ? "review.job.readyOne" : "review.job.readyMany", { count });
}

function ReviewFooter({
  busy,
  commentCount,
  hasChanges,
  canMerge,
  onSendBack,
  onOpenPullRequest,
  onApprove,
}: {
  busy: ReviewBusy;
  commentCount: number;
  hasChanges: boolean;
  canMerge: boolean;
  onSendBack: () => void;
  onOpenPullRequest: () => void;
  onApprove: () => void;
}) {
  const { t } = useTranslation();
  const idle = busy === null;
  return (
    <View style={styles.footer}>
      <Text numberOfLines={1} style={styles.footerText}>
        {readyLabel(commentCount, t)}
      </Text>
      <View style={styles.footerActions}>
        <Button
          variant="outline"
          size="md"
          leftIcon={CornerUpLeft}
          disabled={commentCount === 0 || !idle}
          loading={busy === "send-back"}
          onPress={onSendBack}
          style={styles.outlineButton}
          textStyle={styles.buttonText}
          numberOfLines={1}
          testID="review-send-back"
        >
          {sendBackLabel(commentCount, t)}
        </Button>
        <Button
          variant="outline"
          size="md"
          leftIcon={GitPullRequest}
          disabled={!idle || !hasChanges}
          loading={busy === "pull-request"}
          onPress={onOpenPullRequest}
          style={styles.outlineButton}
          textStyle={styles.buttonText}
          numberOfLines={1}
          testID="review-pull-request"
        >
          {t("review.job.openPullRequest")}
        </Button>
        <Button
          variant="default"
          size="md"
          leftIcon={GitMerge}
          disabled={!canMerge || !idle}
          loading={busy === "merge"}
          onPress={onApprove}
          textStyle={styles.primaryText}
          numberOfLines={1}
          testID="review-approve"
        >
          {t("review.job.approveAndMerge")}
        </Button>
      </View>
    </View>
  );
}

const APPROVE_ACTIONS: readonly KeyboardActionId[] = ["ganger.review.approve"];
const SEND_BACK_ACTIONS: readonly KeyboardActionId[] = ["ganger.review.send-back"];

/** Approve and merge, and Send back, from the keyboard while this review is open. */
function useReviewShortcuts(input: {
  approve: () => void;
  sendBack: () => void;
  canApprove: boolean;
  canSendBack: boolean;
}) {
  const { approve, sendBack } = input;
  const handleApprove = useCallback(() => {
    approve();
    return true;
  }, [approve]);
  const handleSendBack = useCallback(() => {
    sendBack();
    return true;
  }, [sendBack]);
  useKeyboardActionHandler({
    handlerId: "ganger-review-approve",
    actions: APPROVE_ACTIONS,
    enabled: input.canApprove,
    priority: 100,
    handle: handleApprove,
  });
  useKeyboardActionHandler({
    handlerId: "ganger-review-send-back",
    actions: SEND_BACK_ACTIONS,
    enabled: input.canSendBack,
    priority: 100,
    handle: handleSendBack,
  });
}

function ReviewBody({
  serverId,
  agentId,
  agent,
}: {
  serverId: string;
  agentId: string;
  agent: Agent;
}) {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  const workspace = useWorkspace(serverId, agent.workspaceId ?? null);
  const diff = useReviewDiff(serverId, agent, workspace);
  const insights = useReviewInsights(serverId, agentId, agent);
  const draftKey = useMemo(
    () =>
      buildJobReviewDraftKey({
        serverId,
        workspaceId: agent.workspaceId,
        cwd: diff.cwd,
        baseRef: diff.baseRef,
      }),
    [agent.workspaceId, diff.baseRef, diff.cwd, serverId],
  );
  const comments = useReviewComments(draftKey);
  const actions = useReviewActions({
    serverId,
    agentId,
    agent,
    workspace,
    diff,
    draftKey,
    summary: insights.summary,
  });
  const { file } = diff;
  useReviewShortcuts({
    approve: actions.approve,
    sendBack: actions.sendBack,
    canApprove: actions.canMerge && actions.busy === null,
    canSendBack: actions.busy === null,
  });
  return (
    <View style={styles.screen} testID="review-screen">
      <ReviewHeader
        agent={agent}
        projectName={agent.projectPlacement?.projectName ?? workspace?.projectDisplayName ?? null}
        providerLabel={insights.providerLabel}
        totals={diff.totals}
        branch={diff.branch}
        reviewing={insights.reviewer?.running ?? false}
      />
      <View style={[styles.body, isCompact && styles.bodyCompact]}>
        <ReviewAside
          summary={insights.summary}
          files={diff.files}
          selectedPath={file?.path ?? null}
          onSelect={diff.selectFile}
          checks={insights.checks}
          reviewer={insights.reviewer}
          compact={isCompact}
        />
        <View style={styles.main}>
          <View style={styles.toolbar}>
            <Text numberOfLines={1} style={styles.path} dataSet={CODE_SURFACE_DATASET}>
              {file?.path ?? ""}
            </Text>
            <ViewSwitch value={diff.view} onChange={diff.setView} />
          </View>
          <ScrollView style={styles.diff}>
            {file ? (
              <ReviewDiff
                filePath={file.path}
                rows={diff.rows}
                comments={comments.comments}
                editing={comments.editing}
                onEdit={comments.setEditing}
                onSave={comments.save}
                onDelete={comments.remove}
              />
            ) : (
              <Text style={styles.diffEmpty}>
                {t(diff.isLoading ? "review.job.loadingChanges" : "review.job.noChanges")}
              </Text>
            )}
          </ScrollView>
          <ReviewFooter
            busy={actions.busy}
            commentCount={actions.commentCount}
            hasChanges={diff.files.length > 0}
            canMerge={actions.canMerge}
            onSendBack={actions.sendBack}
            onOpenPullRequest={actions.openPullRequest}
            onApprove={actions.approve}
          />
        </View>
      </View>
    </View>
  );
}

export function ReviewScreen({ serverId, agentId }: { serverId: string; agentId: string }) {
  const { t } = useTranslation();
  const agent = useJobAgent(serverId, agentId);
  if (!agent) {
    return (
      <View style={styles.empty}>
        <Text style={styles.emptyText}>{t("review.job.loading")}</Text>
      </View>
    );
  }
  return <ReviewBody serverId={serverId} agentId={agentId} agent={agent} />;
}

const styles = StyleSheet.create((theme) => ({
  screen: {
    flex: 1,
    minWidth: 0,
    backgroundColor: theme.colors.surface0,
  },
  empty: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: theme.colors.surface0,
  },
  emptyText: {
    fontSize: theme.fontSize.base,
    color: theme.colors.foregroundMuted,
  },
  header: {
    height: 72,
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[3.5],
    paddingHorizontal: theme.spacing[6],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  backButton: {
    width: 32,
    height: 32,
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: theme.borderRadius.lg,
  },
  backButtonHovered: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
  headerText: {
    flex: 1,
    minWidth: 0,
    gap: theme.spacing[1],
  },
  titleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    minWidth: 0,
  },
  title: {
    flexShrink: 1,
    fontSize: theme.fontSize.xl,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  status: {
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  statusText: {
    fontSize: 12.5,
    color: theme.colors.foregroundSecondary,
  },
  meta: {
    fontSize: 12.5,
    color: theme.colors.foregroundMuted,
  },
  body: {
    flex: 1,
    minHeight: 0,
    flexDirection: "row",
  },
  bodyCompact: {
    flexDirection: "column",
  },
  aside: {
    width: 260,
    flexGrow: 0,
    flexShrink: 0,
    borderRightWidth: 1,
    borderRightColor: theme.colors.border,
  },
  asideCompact: {
    width: "100%",
    maxHeight: "40%",
    borderRightWidth: 0,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  asideContent: {
    paddingVertical: theme.spacing[4],
    paddingHorizontal: theme.spacing[3],
    gap: theme.spacing[3.5],
  },
  summary: {
    gap: 6,
    paddingHorizontal: 6,
  },
  sectionLabel: {
    fontSize: theme.fontSize.sm,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foregroundMuted,
  },
  summaryText: {
    fontSize: 13,
    lineHeight: 19.5,
    color: theme.colors.foregroundSecondary,
  },
  fileList: {
    gap: 2,
  },
  fileRow: {
    height: 34,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: theme.spacing[3],
    borderRadius: theme.borderRadius.lg,
  },
  fileRowHovered: {
    backgroundColor: theme.colors.surfaceCardHover,
  },
  fileRowSelected: {
    backgroundColor: theme.colors.surface2,
  },
  fileName: {
    flex: 1,
    minWidth: 0,
    fontFamily: theme.fontFamily.mono,
    fontSize: 12.5,
    color: theme.colors.foreground,
  },
  fileStat: {
    flexShrink: 0,
    fontFamily: theme.fontFamily.mono,
    fontSize: 11.5,
    color: theme.colors.foregroundMuted,
  },
  checks: {
    gap: theme.spacing[2],
    padding: theme.spacing[3],
    borderRadius: 10,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  checkRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: theme.spacing[2],
  },
  checkText: {
    flex: 1,
    minWidth: 0,
    fontSize: 12.5,
    color: theme.colors.foreground,
  },
  main: {
    flex: 1,
    minWidth: 0,
    minHeight: 0,
  },
  toolbar: {
    height: 44,
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: theme.spacing[4],
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  path: {
    flex: 1,
    minWidth: 0,
    fontFamily: theme.fontFamily.mono,
    fontSize: 12.5,
    color: theme.colors.foreground,
  },
  switch: {
    flexDirection: "row",
    flexShrink: 0,
    gap: 2,
    padding: 2,
    borderRadius: theme.borderRadius.lg,
    backgroundColor: theme.colors.surfaceField,
  },
  switchOption: {
    height: 28,
    paddingHorizontal: theme.spacing[3],
    justifyContent: "center",
    borderRadius: theme.borderRadius.md,
  },
  switchOptionActive: {
    backgroundColor: theme.colors.surface2,
  },
  switchText: {
    fontSize: 12.5,
    color: theme.colors.foregroundSecondary,
  },
  switchTextActive: {
    fontWeight: theme.fontWeight.medium,
    color: theme.colors.foreground,
  },
  diff: {
    flex: 1,
    minHeight: 0,
  },
  diffEmpty: {
    padding: theme.spacing[6],
    fontSize: 13,
    color: theme.colors.foregroundMuted,
  },
  footer: {
    height: 64,
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 20,
    borderTopWidth: 1,
    borderTopColor: theme.colors.border,
  },
  footerText: {
    flex: 1,
    minWidth: 0,
    fontSize: 12.5,
    color: theme.colors.foregroundSecondary,
  },
  footerActions: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  outlineButton: {
    borderColor: theme.colors.border,
  },
  buttonText: {
    fontSize: 13,
  },
  primaryText: {
    fontSize: 13,
    fontWeight: theme.fontWeight.semibold,
  },
}));
