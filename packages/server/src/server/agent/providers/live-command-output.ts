import type { AgentStreamEvent, ToolCallTimelineItem } from "../agent-sdk-types.js";

/** Often enough to read as live, seldom enough that a noisy build does not flood the clients. */
const EMIT_EVERY_MS = 400;
/** The whole output comes with the finished call. Until then its end is what is worth showing. */
export const LIVE_OUTPUT_TAIL = 4000;

interface RunningCommand {
  item: ToolCallTimelineItem;
  tail: string;
  timer: ReturnType<typeof setTimeout> | null;
  sentAt: number;
}

/** Keeps the end of the output, from the start of a line. */
export function outputTail(text: string): string {
  if (text.length <= LIVE_OUTPUT_TAIL) return text;
  const cut = text.slice(-LIVE_OUTPUT_TAIL);
  const lineStart = cut.indexOf("\n") + 1;
  return lineStart > 0 && lineStart < cut.length ? cut.slice(lineStart) : cut;
}

/** Sends a running command again as it prints, with the end of its output so far. */
export class LiveCommandOutput {
  private readonly commands = new Map<string, RunningCommand>();

  constructor(private readonly emit: (item: ToolCallTimelineItem) => void) {}

  /** Follows the commands a provider reports. Every timeline event passes through here. */
  observe(event: AgentStreamEvent): void {
    if (event.type !== "timeline" || event.item.type !== "tool_call") return;
    const { item } = event;
    if (item.status !== "running" || item.detail.type !== "shell") {
      this.stop(item.callId);
      return;
    }
    const known = this.commands.get(item.callId);
    if (known) known.item = item;
    else this.commands.set(item.callId, { item, tail: "", timer: null, sentAt: 0 });
  }

  append(callId: string | null, text: string): void {
    const command = callId ? this.commands.get(callId) : undefined;
    if (command && text) this.show(command, command.tail + text);
  }

  replace(callId: string, text: string): void {
    const command = this.commands.get(callId);
    if (command && text !== command.tail) this.show(command, text);
  }

  clear(): void {
    for (const callId of this.commands.keys()) this.stop(callId);
  }

  private stop(callId: string): void {
    const command = this.commands.get(callId);
    if (command?.timer) clearTimeout(command.timer);
    this.commands.delete(callId);
  }

  private show(command: RunningCommand, text: string): void {
    command.tail = outputTail(text);
    if (command.timer) return;
    const wait = command.sentAt + EMIT_EVERY_MS - Date.now();
    if (wait <= 0) {
      this.send(command);
      return;
    }
    command.timer = setTimeout(() => {
      command.timer = null;
      this.send(command);
    }, wait);
    command.timer.unref?.();
  }

  private send(command: RunningCommand): void {
    const { item } = command;
    if (item.detail.type !== "shell") return;
    command.sentAt = Date.now();
    this.emit({ ...item, detail: { ...item.detail, output: command.tail } });
  }
}
