import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import type { TFunction } from "i18next";
import type { AgentTimelineItem } from "@ganger/protocol/agent-types";
import type { ParsedDiffFile, PullRequestReadiness } from "@ganger/protocol/messages";
import { useToast } from "@/contexts/toast-api-context";
import { useCheckoutDiffQuery } from "@/git/use-diff-query";
import { useCheckoutStatusQuery } from "@/git/use-status-query";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { buildReviewAttachmentSnapshot, buildReviewDraftKey } from "@/review";
import {
  clearSentReviewDraftComments,
  saveReviewDraftComment,
  useReviewDraftComments,
  useReviewDraftStore,
} from "@/review/store";
import { getHostRuntimeStore, useHostRuntimeClient } from "@/runtime/host-runtime";
import { useSessionStore, type Agent, type WorkspaceDescriptor } from "@/stores/session-store";
import { buildBoardRoute } from "@/utils/host-routes";
import { openExternalUrl } from "@/utils/open-external-url";
import { ReviewActionError } from "@ganger/protocol/job-merge";
import { approveAndMergeJob, openJobPullRequest, sendBackToJob } from "./actions";
import {
  buildReviewChecks,
  findReviewer,
  firstSentence,
  latestAssistantText,
  plainSummary,
  readProjectCheckResults,
  type ReviewCheck,
} from "@ganger/protocol/job-review";
import {
  buildChangeRows,
  buildWholeFileRows,
  diffTotals,
  type DiffTotals,
  type ReviewRow,
} from "./model";
import type { CommentTarget } from "./review-diff";
import { agentNameFor } from "@ganger/protocol/agent-names";

export type DiffView = "changes" | "whole";
export type ReviewBusy = "merge" | "pull-request" | "send-back" | null;

const TIMELINE_TAIL = 200;
const REVIEWER_TAIL = 20;

export function useJobAgent(serverId: string, agentId: string): Agent | null {
  return useSessionStore((state) => state.sessions[serverId]?.agents.get(agentId) ?? null);
}

/** The end of an agent's timeline, read again whenever the agent does something. */
function useTimelineTail(
  serverId: string,
  agentId: string | null,
  activityAt: number,
  limit: number,
): AgentTimelineItem[] {
  const [items, setItems] = useState<AgentTimelineItem[]>([]);
  useEffect(() => {
    if (!agentId) {
      setItems([]);
      return;
    }
    let cancelled = false;
    const client = getHostRuntimeStore().getClient(serverId);
    if (!client) return;
    void client
      .fetchAgentTimeline(agentId, { direction: "tail", limit, projection: "projected" })
      .then((page) => {
        if (!cancelled) setItems(page.entries.map((entry) => entry.item));
        return null;
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [activityAt, agentId, limit, serverId]);
  return items;
}

/** The job's file as it is now, for the Whole file view. */
function useWholeFile(serverId: string, cwd: string, path: string | null, wanted: boolean) {
  const client = useHostRuntimeClient(serverId);
  const [content, setContent] = useState<{ path: string; text: string } | null>(null);
  useEffect(() => {
    if (!wanted || !client || !cwd || !path) return;
    let cancelled = false;
    void client
      .readFile(cwd, path)
      .then((file) => {
        if (!cancelled) setContent({ path, text: new TextDecoder().decode(file.bytes) });
        return null;
      })
      .catch(() => {
        if (!cancelled) setContent(null);
      });
    return () => {
      cancelled = true;
    };
  }, [client, cwd, path, wanted]);
  return content?.path === path ? content.text : null;
}

export interface ReviewDiffState {
  cwd: string;
  baseRef: string | undefined;
  branch: string | null;
  files: ParsedDiffFile[];
  totals: DiffTotals | null;
  isLoading: boolean;
  file: ParsedDiffFile | null;
  selectFile: (path: string) => void;
  view: DiffView;
  setView: (view: DiffView) => void;
  rows: ReviewRow[];
}

/** The branch a job's checkout compares against, and the branch it is on. */
function useCheckoutBase(serverId: string, cwd: string) {
  const { status } = useCheckoutStatusQuery({ serverId, cwd });
  const gitStatus = status?.isGit ? status : null;
  const modernDiff = useSessionStore(
    (state) => state.sessions[serverId]?.serverInfo?.features?.diffSubscription === true,
  );
  // COMPAT(diffSubscription): added in v0.15.0, remove after 2027-05-06.
  const baseRef = (modernDiff ? gitStatus?.comparisonBaseRef : gitStatus?.baseRef) ?? undefined;
  return { isGit: gitStatus !== null, baseRef, currentBranch: gitStatus?.currentBranch ?? null };
}

/** Everything the job changed against its base branch, committed or not. */
export function useReviewDiff(
  serverId: string,
  agent: Agent | null,
  workspace: WorkspaceDescriptor | null,
): ReviewDiffState {
  const cwd = workspace?.workspaceDirectory ?? agent?.cwd ?? "";
  const { isGit, baseRef, currentBranch } = useCheckoutBase(serverId, cwd);
  const diff = useCheckoutDiffQuery({
    serverId,
    cwd,
    mode: "all",
    baseRef,
    enabled: Boolean(cwd) && isGit,
  });
  const [pickedPath, selectFile] = useState<string | null>(null);
  const file = diff.files.find((candidate) => candidate.path === pickedPath) ?? diff.files[0];
  const [view, setView] = useState<DiffView>("changes");
  const wholeText = useWholeFile(serverId, cwd, file?.path ?? null, view === "whole");
  const rows = useMemo(() => {
    if (!file) return [];
    if (view === "whole" && wholeText !== null) return buildWholeFileRows(file, wholeText);
    return buildChangeRows(file);
  }, [file, view, wholeText]);
  return {
    cwd,
    baseRef,
    branch: agent?.projectPlacement?.checkout.currentBranch ?? currentBranch,
    files: diff.files,
    totals: diff.isLoading ? null : diffTotals(diff.files),
    isLoading: diff.isLoading,
    file: file ?? null,
    selectFile,
    view,
    setView,
    rows,
  };
}

export interface ReviewerSummary {
  label: string;
  verdict: string;
  running: boolean;
}

/** What the agent says it did, the checks it ran, and what its reviewer agent concluded. */
export function useReviewInsights(serverId: string, agentId: string, agent: Agent | null) {
  const timeline = useTimelineTail(
    serverId,
    agent ? agentId : null,
    agent?.lastActivityAt.getTime() ?? 0,
    TIMELINE_TAIL,
  );
  // While the agent works its last message is half written, so the summary waits for the turn.
  const working = agent?.status === "running" || agent?.turn.phase === "open";
  const summary = useMemo(
    () => (working ? "" : plainSummary(latestAssistantText(timeline))),
    [timeline, working],
  );
  // The project's own checks, which Ganger runs before the reviewer, say more than the ones the
  // agent happened to run.
  const checks: ReviewCheck[] = useMemo(
    () => readProjectCheckResults(agent?.labels) ?? buildReviewChecks(timeline),
    [agent?.labels, timeline],
  );
  const reviewerAgent = useSessionStore((state) => {
    const agents = state.sessions[serverId]?.agents;
    return agents ? findReviewer(agents.values(), agentId) : null;
  });
  const reviewerTimeline = useTimelineTail(
    serverId,
    reviewerAgent?.id ?? null,
    reviewerAgent?.lastActivityAt.getTime() ?? 0,
    REVIEWER_TAIL,
  );
  const { entries: providerEntries } = useProvidersSnapshot(serverId);
  const reviewer: ReviewerSummary | null = useMemo(() => {
    if (!reviewerAgent) return null;
    const running = reviewerAgent.status === "running" || reviewerAgent.status === "initializing";
    return {
      label: agentNameFor(reviewerAgent.provider, providerEntries),
      verdict: running ? "" : firstSentence(latestAssistantText(reviewerTimeline) ?? ""),
      running,
    };
  }, [providerEntries, reviewerAgent, reviewerTimeline]);
  const providerLabel = agent ? agentNameFor(agent.provider, providerEntries) : "";
  return { summary, checks, reviewer, providerLabel };
}

/** The reviewer's line comments, kept as drafts until they are sent back. */
export function useReviewComments(draftKey: string) {
  const comments = useReviewDraftComments(draftKey);
  const [editing, setEditing] = useState<CommentTarget | null>(null);
  const save = useCallback(
    (target: CommentTarget, body: string) => {
      saveReviewDraftComment({
        key: draftKey,
        id: target.commentId,
        comment: {
          filePath: target.filePath,
          side: target.side,
          lineNumber: target.lineNumber,
          body,
        },
      });
      setEditing(null);
    },
    [draftKey],
  );
  const remove = useCallback(
    (id: string) => useReviewDraftStore.getState().deleteComment({ key: draftKey, id }),
    [draftKey],
  );
  return { comments, editing, setEditing, save, remove };
}

export function buildJobReviewDraftKey(input: {
  serverId: string;
  workspaceId: string | undefined;
  cwd: string;
  baseRef: string | undefined;
}): string {
  return buildReviewDraftKey({ ...input, mode: "all", ignoreWhitespace: false });
}

function readinessMessage(readiness: PullRequestReadiness, t: TFunction): string {
  const host = readiness.host ?? "github.com";
  switch (readiness.status) {
    case "no_remote":
      return t("review.job.pullRequest.noRemote");
    case "host_blocked":
      return t("review.job.pullRequest.hostBlocked", { host });
    case "cli_missing":
      return t("review.job.pullRequest.ghMissing");
    case "signed_out":
      return t("review.job.pullRequest.ghSignedOut", { host });
    default:
      return t("review.job.pullRequest.failed");
  }
}

function actionErrorMessage(error: unknown, t: TFunction): string {
  if (error instanceof ReviewActionError && error.step === "conflict") {
    return t("review.job.merge.conflict");
  }
  return error instanceof Error && error.message ? error.message : t("review.job.merge.failed");
}

/** Approve and merge, send back with comments, and open a pull request, with their feedback. */
export function useReviewActions(input: {
  serverId: string;
  agentId: string;
  agent: Agent | null;
  workspace: WorkspaceDescriptor | null;
  diff: ReviewDiffState;
  draftKey: string;
  summary: string;
}) {
  const { serverId, agentId, agent, workspace, diff, draftKey, summary } = input;
  const { t } = useTranslation();
  const toast = useToast();
  const client = useHostRuntimeClient(serverId);
  const comments = useReviewDraftComments(draftKey);
  const [busy, setBusy] = useState<ReviewBusy>(null);
  const run = useCallback(
    async (kind: Exclude<ReviewBusy, null>, action: () => Promise<void>) => {
      setBusy(kind);
      try {
        await action();
      } catch (error) {
        toast.error(actionErrorMessage(error, t));
      } finally {
        setBusy(null);
      }
    },
    [t, toast],
  );
  const title = agent?.title?.trim() || t("board.newJob");
  const { cwd, baseRef, files } = diff;

  const sendBack = useCallback(() => {
    if (!client) return;
    const sent = [...comments];
    const attachment = buildReviewAttachmentSnapshot({
      reviewDraftKey: draftKey,
      cwd,
      mode: "all",
      baseRef,
      comments: sent,
      diffFiles: files,
    });
    if (!attachment) {
      toast.error(t("review.feedback.no-context"));
      return;
    }
    void run("send-back", async () => {
      await sendBackToJob({
        client,
        serverId,
        agentId,
        text: t("review.feedback.prompt"),
        attachment,
      });
      clearSentReviewDraftComments({ key: draftKey, comments: sent });
      toast.show(t("review.job.sentBack"), { variant: "success" });
    });
  }, [agentId, baseRef, client, comments, cwd, draftKey, files, run, serverId, t, toast]);

  const approve = useCallback(() => {
    const workspaceId = agent?.workspaceId;
    if (!client || !workspace || !workspaceId) return;
    void run("merge", async () => {
      await approveAndMergeJob({
        client,
        serverId,
        workspaceId,
        cwd,
        title,
        hasUncommittedChanges: workspace.gitRuntime?.isDirty === true,
      });
      toast.show(t("review.job.merge.done", { project: workspace.projectDisplayName }), {
        variant: "success",
      });
      router.navigate(buildBoardRoute());
    });
  }, [agent?.workspaceId, client, cwd, run, serverId, t, title, toast, workspace]);

  const openPullRequest = useCallback(() => {
    if (!client) return;
    void run("pull-request", async () => {
      const result = await openJobPullRequest({ client, cwd, title, body: summary });
      if (result.kind === "not-ready") {
        toast.error(readinessMessage(result.readiness, t));
        return;
      }
      toast.show(t("review.job.pullRequest.opened"), { variant: "success" });
      if (result.url) await openExternalUrl(result.url);
    });
  }, [client, cwd, run, summary, t, title, toast]);

  return {
    busy,
    commentCount: comments.length,
    canMerge: workspace?.workspaceKind === "worktree" && files.length > 0,
    sendBack,
    approve,
    openPullRequest,
  };
}
