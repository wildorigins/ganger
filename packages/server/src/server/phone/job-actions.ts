import type { Logger } from "pino";
import type { DaemonClient } from "@ganger/client/internal/daemon-client";
import {
  isOpenAgentTabLabel,
  OPEN_IN_TERMINAL_LABEL,
  PARENT_AGENT_ID_LABEL,
  PARENT_SERVER_ID_LABEL,
} from "@ganger/protocol/agent-labels";
import type { AgentPermissionResponse } from "@ganger/protocol/agent-types";
import { CHECKS_FAILED_LABEL, CHECKS_LABEL, type BoardColumnId } from "@ganger/protocol/board";
import { mergeJobBranch, ReviewActionError } from "@ganger/protocol/job-merge";
import {
  buildReviewChecks,
  CHECKS_RESULTS_LABEL,
  latestAssistantText,
  plainSummary,
  readProjectCheckResults,
  type ReviewCheck,
} from "@ganger/protocol/job-review";
import type { ParsedDiffFile } from "@ganger/protocol/messages";
import { NETWORK_REQUEST_ACTION, networkRequestHost } from "@ganger/protocol/network-request";
import type { AgentManager } from "../agent/agent-manager.js";
import { respondToAgentPermission } from "../agent/permission-response.js";
import type { BoardEntry, JobBoard } from "../jobs/job-board.js";
import type { QueueRuntime } from "../jobs/queue-runtime.js";
import { phoneDiff, phoneFiles, reviewAttachment, type PhoneComment } from "./job-diff.js";
import { answerFor, requestFor, type OpenForms } from "./questions.js";
import { clip, PhoneError } from "./phone-types.js";

const REVIEW_PROMPT = "Please address this code review.";
const SUMMARY_LIMIT = 20_000;
const REVIEW_ROWS = 200;
const HAND_OFF_CHARS = 6000;
const MAX_REMEMBERED = 200;
/** What a job's own state says about it, and what belongs to one agent only. */
const LEFT_BEHIND = new Set([
  CHECKS_LABEL,
  CHECKS_FAILED_LABEL,
  CHECKS_RESULTS_LABEL,
  OPEN_IN_TERMINAL_LABEL,
  PARENT_AGENT_ID_LABEL,
  PARENT_SERVER_ID_LABEL,
]);

const CHECK_NAMES: Record<ReviewCheck["kind"], string> = {
  tests: "Tests",
  types: "Types",
  lint: "Lint",
  project: "Check",
};

export interface JobActionsDeps {
  client: () => Promise<DaemonClient>;
  agentManager: AgentManager;
  board: Pick<JobBoard, "jobs" | "conversations" | "columnOf">;
  queue: Pick<QueueRuntime, "queue" | "stopAll" | "stopAgent">;
  /** Why this PC may not write to a job, such as one that moved to another PC. */
  writeRefusal: (agentId: string) => string | null;
  forms: OpenForms;
  /** Something changed that the board itself does not tell. */
  changed: () => void;
  logger: Logger;
}

interface Checkout {
  baseRef: string | null;
  /** The branch the work goes into, as people name it. */
  base: string;
  isDirty: boolean;
  ahead: number;
}

/** What a phone may do with a job. Each goes the way the app's own button for it goes. */
export class JobActions {
  /** One change to a job at a time. A merge asked for twice is one merge with two answers. */
  private readonly busy = new Map<string, string>();
  private readonly merging = new Map<string, Promise<{ base: string }>>();
  /** Merged jobs are gone from the board, and a phone that lost the answer may ask again. */
  private readonly merged = new Map<string, string>();

  constructor(private readonly deps: JobActionsDeps) {}

  entry(id: string): BoardEntry {
    const entry = this.deps.board.conversations().find((candidate) => candidate.id === id);
    if (entry) return entry;
    if (this.queuedId(id)) throw new PhoneError("conflict", "That job has not started yet");
    throw new PhoneError("not_found", "There is no such job here");
  }

  /** The job, when this PC may write to it. */
  private writable(id: string): BoardEntry {
    const refusal = this.deps.writeRefusal(id);
    if (refusal) throw new PhoneError("conflict", refusal);
    return this.entry(id);
  }

  canMessage(entry: BoardEntry): boolean {
    return !this.deps.writeRefusal(entry.id) && !entry.labels?.[OPEN_IN_TERMINAL_LABEL];
  }

  async message(id: string, text: string): Promise<void> {
    const entry = this.writable(id);
    if (!this.canMessage(entry)) {
      throw new PhoneError("conflict", "That chat is open in a terminal on the PC");
    }
    if (this.busy.has(id)) throw this.isBusy(id);
    const client = await this.deps.client();
    await client.sendAgentMessage(id, text, { activeTurnBehavior: "steer" });
  }

  async answer(
    id: string,
    requestId: string,
    answer: { optionId?: string; text?: string },
  ): Promise<void> {
    const { forms } = this.deps;
    const entry = this.writable(id);
    const request = requestFor(entry.agent.pendingPermissions, requestId, forms);
    const answered = answerFor(request, answer, forms);
    if (answered.kind === "more") {
      forms.set(request.id, answered.answers);
      this.deps.changed();
      return;
    }
    await this.respond(id, request.id, answered.response);
    forms.delete(request.id);
  }

  async answerNetwork(
    id: string,
    requestId: string,
    answer: "deny" | "once" | "always",
  ): Promise<void> {
    const entry = this.writable(id);
    const request = entry.agent.pendingPermissions.find((open) => open.id === requestId);
    if (!request || !networkRequestHost(request)) {
      throw new PhoneError("conflict", "That address is no longer waiting for an answer");
    }
    const selectedActionId = NETWORK_REQUEST_ACTION[answer];
    await this.respond(
      id,
      requestId,
      answer === "deny"
        ? { behavior: "deny", selectedActionId, message: "Denied by user" }
        : { behavior: "allow", selectedActionId },
    );
  }

  /** Someone holds the paired phone, so this is the user's own answer, as a click in the app is. */
  private async respond(
    id: string,
    requestId: string,
    response: AgentPermissionResponse,
  ): Promise<void> {
    const { agentManager, logger } = this.deps;
    const agent = agentManager.getAgent(id);
    const isOpen =
      agent?.pendingPermissions.has(requestId) && !agent.inFlightPermissionResponses.has(requestId);
    if (!isOpen) throw new PhoneError("conflict", "It was answered somewhere else");
    await respondToAgentPermission({
      agentManager,
      agentId: id,
      requestId,
      response,
      responder: { user: true },
      logger,
    });
  }

  private async checkout(entry: BoardEntry): Promise<Checkout | null> {
    const client = await this.deps.client();
    const status = await client.getCheckoutStatus(entry.agent.cwd);
    if (status.error) throw new Error(status.error.message);
    if (!status.isGit) return null;
    return {
      baseRef: status.comparisonBaseRef ?? status.baseRef,
      base: (status.baseRef ?? "").replace(/^origin\//, ""),
      isDirty: status.isDirty,
      ahead: status.aheadBehind?.ahead ?? 0,
    };
  }

  private async diff(entry: BoardEntry): Promise<{
    checkout: Checkout | null;
    files: ParsedDiffFile[];
  }> {
    const checkout = await this.checkout(entry);
    if (!checkout) return { checkout, files: [] };
    const client = await this.deps.client();
    const { baseRef } = checkout;
    const diff = await client.getCheckoutDiff(entry.agent.cwd, {
      mode: "all",
      ...(baseRef ? { baseRef } : {}),
    });
    if (diff.error) throw new Error(diff.error.message);
    return { checkout, files: diff.files };
  }

  async changes(id: string) {
    const { files } = await this.diff(this.entry(id));
    return {
      files: phoneFiles(files),
      added: files.reduce((sum, file) => sum + file.additions, 0),
      removed: files.reduce((sum, file) => sum + file.deletions, 0),
    };
  }

  async fileDiff(id: string, path: string) {
    const { files } = await this.diff(this.entry(id));
    const file = files.find((candidate) => candidate.path === path);
    if (!file) throw new PhoneError("not_found", "That file has no changes any more");
    return phoneDiff(file);
  }

  async review(id: string) {
    const entry = this.entry(id);
    const client = await this.deps.client();
    const [{ checkout, files }, timeline, isWorktree] = await Promise.all([
      this.diff(entry),
      client.fetchAgentTimeline(id, {
        direction: "tail",
        limit: REVIEW_ROWS,
        projection: "projected",
      }),
      this.isWorktree(entry),
    ]);
    const items = timeline.entries.map((row) => row.item);
    const checks = readProjectCheckResults(entry.labels) ?? buildReviewChecks(items);
    const summary = this.isAtRest(entry) ? plainSummary(latestAssistantText(items)) : "";
    return {
      summary: summary ? clip(summary, SUMMARY_LIMIT) : null,
      checks: checks.map((check) => ({
        label: check.name ?? CHECK_NAMES[check.kind],
        state: check.state,
        detail: check.passed === null ? null : `${check.passed} tests passed`,
      })),
      files: phoneFiles(files),
      base: checkout?.base ?? "",
      canMerge: isWorktree && this.mergeRefusal(entry, checkout) === null,
    };
  }

  async sendBack(id: string, comments: readonly PhoneComment[]): Promise<void> {
    await this.alone(id, "being sent back", async () => {
      const entry = this.writable(id);
      if (!this.canMessage(entry)) {
        throw new PhoneError("conflict", "That chat is open in a terminal on the PC");
      }
      const { checkout, files } = await this.diff(entry);
      const attachment = reviewAttachment({
        cwd: entry.agent.cwd,
        baseRef: checkout?.baseRef ?? null,
        files,
        comments,
      });
      const client = await this.deps.client();
      await client.sendAgentMessage(id, REVIEW_PROMPT, {
        attachments: [attachment],
        activeTurnBehavior: "steer",
      });
    });
  }

  merge(id: string): Promise<{ base: string }> {
    const underWay = this.merging.get(id);
    if (underWay) return underWay;
    const base = this.merged.get(id);
    const isHere = this.deps.board.jobs().some((job) => job.id === id);
    if (base !== undefined && !isHere) return Promise.resolve({ base });
    const merge = this.alone(id, "being merged", () => this.mergeNow(id)).finally(() =>
      this.merging.delete(id),
    );
    this.merging.set(id, merge);
    return merge;
  }

  private async mergeNow(id: string): Promise<{ base: string }> {
    const entry = this.writable(id);
    const [checkout, isWorktree] = await Promise.all([
      this.checkout(entry),
      this.isWorktree(entry),
    ]);
    const refusal = isWorktree
      ? this.mergeRefusal(entry, checkout)
      : "That job works in the project's own folder";
    if (refusal || !checkout) throw new PhoneError("conflict", refusal ?? "Nothing to merge");
    const client = await this.deps.client();
    try {
      await mergeJobBranch(client, {
        cwd: entry.agent.cwd,
        title: entry.agent.title?.trim() || "Job",
        hasUncommittedChanges: checkout.isDirty,
      });
    } catch (error) {
      if (error instanceof ReviewActionError && error.step === "conflict") {
        throw new PhoneError("merge_conflict", error.message);
      }
      throw error;
    }
    const { base } = checkout;
    this.merged.set(id, base);
    if (this.merged.size > MAX_REMEMBERED) this.merged.delete(this.merged.keys().next().value!);
    // The work is in. A worktree that stays behind is untidy, but no reason to say it failed.
    await client
      .archiveWorkspace(entry.agent.workspaceId!)
      .then((result) => {
        if (result.error) throw new Error(result.error);
        return undefined;
      })
      .catch((error: unknown) =>
        this.deps.logger.warn({ err: error, agentId: id }, "A merged job was not put away"),
      );
    return { base };
  }

  private mergeRefusal(entry: BoardEntry, checkout: Checkout | null): string | null {
    const refusal = this.deps.writeRefusal(entry.id);
    if (refusal) return refusal;
    if (!this.isAtRest(entry)) return "The agent is still at work on it";
    if (!checkout || (checkout.ahead === 0 && !checkout.isDirty)) return "Nothing to merge";
    return null;
  }

  private isAtRest(entry: BoardEntry): boolean {
    const resting: BoardColumnId[] = ["review", "needs-you"];
    return (
      entry.turn?.phase !== "open" &&
      entry.agent.pendingPermissions.length === 0 &&
      resting.includes(this.deps.board.columnOf(entry))
    );
  }

  private async isWorktree(entry: BoardEntry): Promise<boolean> {
    const { workspaceId } = entry.agent;
    if (!workspaceId) return false;
    const client = await this.deps.client();
    return (await client.findWorkspace(workspaceId))?.workspaceKind === "worktree";
  }

  /**
   * Another agent takes the job on: it gets the same folder, name and place on the board, and is
   * told what was asked and what the first one said last.
   */
  async handOff(id: string, provider: string): Promise<void> {
    await this.alone(id, "being handed over", async () => {
      const entry = this.writable(id);
      if (entry.agent.provider === provider) {
        throw new PhoneError("conflict", "That agent already has the job");
      }
      const client = await this.deps.client();
      const { entries } = await client.getProvidersSnapshot({ cwd: entry.agent.cwd });
      const known = entries.find((candidate) => candidate.provider === provider);
      if (!known || known.enabled === false || known.status === "unavailable") {
        throw new PhoneError("not_found", "That agent is not set up on this PC");
      }
      await this.deps.queue.stopAgent(id);
      await client.createAgent({
        provider,
        cwd: entry.agent.cwd,
        ...(entry.agent.workspaceId ? { workspaceId: entry.agent.workspaceId } : {}),
        title: entry.agent.title ?? undefined,
        labels: Object.fromEntries(
          Object.entries(entry.agent.labels).filter(
            ([label]) => !LEFT_BEHIND.has(label) && !isOpenAgentTabLabel(label),
          ),
        ),
        initialPrompt: await this.handOffPrompt(client, id),
      });
      await client.archiveAgent(id);
    });
  }

  private async handOffPrompt(client: DaemonClient, id: string): Promise<string> {
    const { entries } = await client.fetchAgentTimeline(id, {
      direction: "tail",
      limit: 0,
      projection: "projected",
    });
    const items = entries.map((row) => row.item);
    const asked = items.flatMap((item) => (item.type === "user_message" ? [item.text] : []));
    const said = latestAssistantText(items);
    return [
      "Another agent started this job and you are taking it over. Its changes are in this folder, committed or not. Look at them first, then finish the job.",
      `What was asked:\n${clip(asked[0] ?? "", HAND_OFF_CHARS)}`,
      ...(asked.length > 1
        ? [`What was asked after that:\n${clip(asked.slice(1).join("\n\n"), HAND_OFF_CHARS)}`]
        : []),
      ...(said ? [`What the other agent said last:\n${clip(said, HAND_OFF_CHARS)}`] : []),
    ].join("\n\n");
  }

  async checkpoints(id: string) {
    this.entry(id);
    const client = await this.deps.client();
    const state = await client.getJobState(id);
    return {
      checkpoints: (state?.checkpoints ?? [])
        .map(({ id: checkpointId, at, label, kind }) => ({ id: checkpointId, at, label, kind }))
        .toReversed(),
    };
  }

  async restore(id: string, checkpointId: string): Promise<void> {
    await this.alone(id, "going back to a checkpoint", async () => {
      const entry = this.writable(id);
      if (entry.turn?.phase === "open") {
        throw new PhoneError("conflict", "The agent is still at work on it");
      }
      const client = await this.deps.client();
      const state = await client.getJobState(id);
      if (!state?.checkpoints.some((checkpoint) => checkpoint.id === checkpointId)) {
        throw new PhoneError("not_found", "There is no such checkpoint");
      }
      await client.restoreJobCheckpoint(id, checkpointId);
    });
  }

  async stop(id: string): Promise<void> {
    this.writable(id);
    await this.deps.queue.stopAgent(id);
    this.deps.changed();
  }

  /** Takes a job off the board. The folder of one that had started stays, with its work. */
  async remove(id: string): Promise<void> {
    const queuedId = this.queuedId(id);
    if (queuedId && (await this.deps.queue.queue.remove(queuedId))) return;
    await this.alone(id, "being removed", async () => {
      this.writable(id);
      await this.deps.queue.stopAgent(id);
      const client = await this.deps.client();
      await client.archiveAgent(id);
    });
  }

  private queuedId(agentId: string): string | null {
    const { jobs } = this.deps.queue.queue.view();
    return jobs.find((job) => job.agentId === agentId)?.id ?? null;
  }

  private isBusy(id: string): PhoneError {
    return new PhoneError("conflict", `That job is ${this.busy.get(id)}`);
  }

  private async alone<T>(id: string, doing: string, run: () => Promise<T>): Promise<T> {
    if (this.busy.has(id)) throw this.isBusy(id);
    this.busy.set(id, doing);
    try {
      return await run();
    } finally {
      this.busy.delete(id);
    }
  }
}
