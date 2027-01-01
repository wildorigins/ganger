import type { LinkSocket } from "../linked-devices/link-socket.js";
import type { BoardEntry, JobBoard } from "../jobs/job-board.js";
import type { JobView } from "./job-view.js";
import { clip, type PhoneAlert, type PhoneJob, type PhoneNamed } from "./phone-types.js";

const TEXT_LIMIT = 2000;
const MAX_ALERTS = 30;
const WAIT_MS = 200;

export interface PhoneAlertsOptions {
  link: Pick<LinkSocket, "list" | "send" | "onDevices">;
  board: Pick<JobBoard, "conversations" | "watch"> & { readonly ready: boolean };
  view: Pick<JobView, "job">;
  agents: () => readonly PhoneNamed[];
}

/** What a job wants from the user, each under an id that stays the same while it is open. */
export function alertsOf(entry: BoardEntry, job: PhoneJob): PhoneAlert[] {
  const at = entry.attentionTimestamp ?? entry.lastActivityAt;
  const base = {
    job: job.id,
    title: job.title,
    project: job.project,
    agentName: job.agentName,
    options: [],
    freeText: false,
    requestId: null,
    host: null,
    at: at.toISOString(),
  };
  const alerts: PhoneAlert[] = [];
  const { question, network } = job;
  if (question) {
    // Nobody should allow from a notification what it can only show the start of.
    const isWhole = question.text.length <= TEXT_LIMIT;
    alerts.push({
      ...base,
      id: question.requestId,
      kind: "question",
      text: clip(question.text, TEXT_LIMIT),
      options: isWhole ? question.options : [],
      freeText: question.freeText,
      requestId: question.requestId,
    });
  }
  if (network) {
    alerts.push({
      ...base,
      id: network.requestId,
      kind: "network",
      text: network.host,
      requestId: network.requestId,
      host: network.host,
    });
  }
  // Seen on the PC, it is no longer news.
  if (alerts.length > 0 || !entry.agent.requiresAttention) return alerts;
  const id = `${job.state}-${job.id}-${at.getTime()}`;
  if (job.state === "review") alerts.push({ ...base, id, kind: "review", text: "" });
  if (job.state === "needs_you") {
    alerts.push({ ...base, id, kind: "error", text: clip(job.error ?? "", TEXT_LIMIT) });
  }
  return alerts;
}

/**
 * Tells every phone in reach what waits for the user, and takes it back when it was answered,
 * wherever that was. Nothing is kept for a phone out of reach: it gets the open ones on its
 * return.
 */
export class PhoneAlerts {
  /** What each phone in reach was told, by the alert's id. */
  private readonly told = new Map<string, Set<string>>();
  private stopWatching: (() => void) | null = null;
  private stopFollowing: (() => void) | null = null;
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly options: PhoneAlertsOptions) {}

  start(): void {
    this.stopFollowing = this.options.link.onDevices(() => this.follow());
    this.follow();
  }

  stop(): void {
    this.stopFollowing?.();
    this.stopFollowing = null;
    this.watch(false);
    this.told.clear();
  }

  /** Something changed that the board itself does not tell. */
  readonly soon = (): void => {
    if (this.timer || !this.stopWatching) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      this.tell();
    }, WAIT_MS);
    this.timer.unref();
  };

  private follow(): void {
    const phones = this.phones();
    for (const id of this.told.keys()) if (!phones.includes(id)) this.told.delete(id);
    this.watch(phones.length > 0);
    if (phones.some((id) => !this.told.has(id))) this.soon();
  }

  private phones(): string[] {
    return this.options.link
      .list()
      .filter((device) => device.type === "phone" && device.usable)
      .map((device) => device.id);
  }

  private watch(wanted: boolean): void {
    if (wanted) {
      this.stopWatching ??= this.options.board.watch(this.soon);
      return;
    }
    this.stopWatching?.();
    this.stopWatching = null;
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  private open(): Map<string, PhoneAlert> {
    const agents = this.options.agents();
    const alerts = this.options.board
      .conversations()
      .flatMap((entry) => alertsOf(entry, this.options.view.job(entry, agents)));
    alerts.sort((a, b) => b.at.localeCompare(a.at));
    return new Map(alerts.slice(0, MAX_ALERTS).map((alert) => [alert.id, alert]));
  }

  private tell(): void {
    // An empty board that is still being read would take every notification off the phone.
    if (!this.options.board.ready) return;
    const open = this.open();
    for (const id of this.phones()) this.tellPhone(id, open);
  }

  private tellPhone(id: string, open: ReadonlyMap<string, PhoneAlert>): void {
    const { link } = this.options;
    const told = this.told.get(id);
    if (!told) {
      const alerts = [...open.values()];
      if (link.send(id, { type: "wildos.ganger.alerts", body: { alerts } })) {
        this.told.set(id, new Set(open.keys()));
      }
      return;
    }
    for (const [alertId, alert] of open) {
      if (told.has(alertId)) continue;
      if (link.send(id, { type: "wildos.ganger.alert", body: { ...alert } })) told.add(alertId);
    }
    for (const alertId of told) {
      if (open.has(alertId)) continue;
      if (link.send(id, { type: "wildos.ganger.alert.clear", body: { id: alertId } })) {
        told.delete(alertId);
      }
    }
  }
}
