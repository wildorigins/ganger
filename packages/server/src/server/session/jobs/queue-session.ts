import type { SessionInboundMessage, SessionOutboundMessage } from "@ganger/protocol/messages";
import type { QueueRuntime } from "../../jobs/queue-runtime.js";
import type { SessionDelivery } from "../owned-subscriptions/index.js";

type QueueRequest<T extends SessionInboundMessage["type"]> = Extract<
  SessionInboundMessage,
  { type: T }
>;

/** What the app asks about the jobs waiting to start, and its Pause and Stop all. */
export class QueueSession {
  constructor(
    private readonly runtime: Pick<QueueRuntime, "queue" | "stopAll">,
    private readonly delivery: SessionDelivery,
    private readonly emit: (message: SessionOutboundMessage) => void,
  ) {}

  dispatch(message: SessionInboundMessage): Promise<void> | undefined {
    const { queue } = this.runtime;
    switch (message.type) {
      case "jobs.queue.get.request":
        return this.get(message);
      case "jobs.queue.add.request":
        return this.finish(message.requestId, "jobs.queue.add.response", () =>
          queue.add(message.jobs),
        );
      case "jobs.queue.remove.request":
        return this.finish(message.requestId, "jobs.queue.remove.response", () =>
          queue.remove(message.id),
        );
      case "jobs.queue.set_paused.request":
        return this.finish(message.requestId, "jobs.queue.set_paused.response", () =>
          queue.setPaused(message.paused),
        );
      case "jobs.stop_all.request":
        return this.stopAll(message);
      default:
        return undefined;
    }
  }

  private async get(message: QueueRequest<"jobs.queue.get.request">): Promise<void> {
    const { queue } = this.runtime;
    const reply = (subscriptionId?: string) =>
      this.emit({
        type: "jobs.queue.get.response",
        payload: {
          requestId: message.requestId,
          queue: queue.view(),
          ...(subscriptionId && { subscriptionId }),
        },
      });
    if (!message.observe) {
      reply();
      return;
    }
    let stop = () => {};
    const owner = this.delivery.begin("job-queue", undefined, () => stop());
    stop = queue.observe(() =>
      owner.emit({
        type: "jobs.queue.changed",
        payload: { subscriptionId: owner.id, queue: queue.view() },
      }),
    );
    reply(owner.id);
  }

  private async finish(
    requestId: string,
    type:
      | "jobs.queue.add.response"
      | "jobs.queue.remove.response"
      | "jobs.queue.set_paused.response",
    run: () => Promise<unknown>,
  ): Promise<void> {
    const error = await run().then(() => null, messageOf);
    this.emit({ type, payload: { requestId, error, queue: this.runtime.queue.view() } });
  }

  private async stopAll(message: QueueRequest<"jobs.stop_all.request">): Promise<void> {
    const outcome = await this.runtime.stopAll().then(
      (stopped) => ({ stopped, error: null }),
      (error: unknown) => ({ stopped: 0, error: messageOf(error) }),
    );
    this.emit({
      type: "jobs.stop_all.response",
      payload: { requestId: message.requestId, ...outcome },
    });
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
