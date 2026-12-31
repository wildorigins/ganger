import type { SessionInboundMessage, SessionOutboundMessage } from "@ganger/protocol/messages";
import type { ShareState } from "@ganger/protocol/share";
import type { Sharing } from "../../share/sharing.js";
import type { SessionDelivery } from "../owned-subscriptions/index.js";

type ShareRequest<T extends SessionInboundMessage["type"]> = Extract<
  SessionInboundMessage,
  { type: T }
>;

/** What the app asks about jobs shared between two PCs. */
export class ShareSession {
  constructor(
    private readonly sharing: Sharing,
    private readonly delivery: SessionDelivery,
    private readonly emit: (message: SessionOutboundMessage) => void,
  ) {}

  dispatch(message: SessionInboundMessage): Promise<void> | undefined {
    switch (message.type) {
      case "share.state.get.request":
        return this.getState(message);
      case "share.settings.set.request":
        return this.setSettings(message);
      case "share.move.check.request":
        return this.checkMove(message);
      case "share.move.start.request":
        return this.finish(message.requestId, "share.move.start.response", () =>
          this.sharing.move(message.agentId, message.toServerId),
        );
      case "share.carry_on.request":
        return this.finish(message.requestId, "share.carry_on.response", () =>
          this.sharing.carryOn(message.agentId),
        );
      case "share.versions.get.request":
        return this.getVersions(message);
      case "share.versions.choose.request":
        return this.finish(message.requestId, "share.versions.choose.response", () =>
          this.sharing.service.choose(message.agentId, message.keep),
        );
      default:
        return undefined;
    }
  }

  private async getState(message: ShareRequest<"share.state.get.request">): Promise<void> {
    const reply = (state: ShareState, subscriptionId?: string) =>
      this.emit({
        type: "share.state.get.response",
        payload: { requestId: message.requestId, state, ...(subscriptionId && { subscriptionId }) },
      });
    if (!message.observe) {
      reply(this.sharing.state());
      return;
    }
    let stop = () => {};
    const owner = this.delivery.begin("share", undefined, () => stop());
    stop = this.sharing.observe(() =>
      owner.emit({
        type: "share.state.changed",
        payload: { subscriptionId: owner.id, state: this.sharing.state() },
      }),
    );
    reply(this.sharing.state(), owner.id);
  }

  private async setSettings(message: ShareRequest<"share.settings.set.request">): Promise<void> {
    const outcome = await attempt(() => this.sharing.setSettings(message.settings));
    this.emit({
      type: "share.settings.set.response",
      payload: {
        requestId: message.requestId,
        error: outcome.error,
        settings: this.sharing.settings(),
      },
    });
  }

  private async checkMove(message: ShareRequest<"share.move.check.request">): Promise<void> {
    const { value, error } = await attempt(() =>
      this.sharing.check(message.agentId, message.toServerId),
    );
    this.emit({
      type: "share.move.check.response",
      payload: { requestId: message.requestId, check: value, error },
    });
  }

  private async getVersions(message: ShareRequest<"share.versions.get.request">): Promise<void> {
    const { value, error } = await attempt(() => this.sharing.versions(message.agentId));
    this.emit({
      type: "share.versions.get.response",
      payload: { requestId: message.requestId, versions: value, error },
    });
  }

  private async finish(
    requestId: string,
    type:
      | "share.move.start.response"
      | "share.carry_on.response"
      | "share.versions.choose.response",
    run: () => Promise<void>,
  ): Promise<void> {
    const { error } = await attempt(run);
    this.emit({ type, payload: { requestId, error } });
  }
}

async function attempt<T>(
  run: () => Promise<T>,
): Promise<{ value: T; error: null } | { value: null; error: string }> {
  try {
    return { value: await run(), error: null };
  } catch (error) {
    return { value: null, error: error instanceof Error ? error.message : String(error) };
  }
}
