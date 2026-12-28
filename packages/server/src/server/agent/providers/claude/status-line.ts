import type { AgentUsage } from "../../agent-sdk-types.js";
import { runInAgentShell } from "../../agent-shell.js";

export interface StatusLineInput {
  sessionId: string | null;
  transcriptPath: string | null;
  cwd: string;
  model: { id: string; label: string } | null;
  effort: string | null;
  outputStyle: string | null;
  usage: AgentUsage | undefined;
}

/**
 * What Claude Code writes to a status line command, with the fields only its terminal knows (lines
 * changed, time spent) left out. Scripts treat a missing field as unknown.
 */
export function buildStatusLinePayload(input: StatusLineInput): Record<string, unknown> {
  const used = input.usage?.contextWindowUsedTokens;
  const size = input.usage?.contextWindowMaxTokens;
  const percentage =
    used !== undefined && size ? Math.min(100, Math.round((used / size) * 100)) : null;
  return {
    hook_event_name: "Status",
    session_id: input.sessionId ?? "",
    transcript_path: input.transcriptPath ?? "",
    cwd: input.cwd,
    workspace: { current_dir: input.cwd, project_dir: input.cwd, added_dirs: [] },
    ...(input.model
      ? { model: { id: input.model.id, display_name: input.model.label } }
      : { model: { id: "", display_name: "Claude" } }),
    ...(input.effort ? { effort: { level: input.effort } } : {}),
    output_style: { name: input.outputStyle ?? "default" },
    cost: { total_cost_usd: input.usage?.totalCostUsd ?? 0 },
    context_window: {
      total_input_tokens: input.usage?.inputTokens ?? 0,
      total_output_tokens: input.usage?.outputTokens ?? 0,
      ...(size ? { context_window_size: size } : {}),
      used_percentage: percentage,
      remaining_percentage: percentage === null ? null : 100 - percentage,
    },
    exceeds_200k_tokens: used !== undefined && used > 200_000,
  };
}

const TIMEOUT_MS = 5_000;
const KEEP_CHARS = 8_000;

/** What the command printed, or nothing when it failed, as in the terminal. */
export async function runStatusLine(command: string, input: StatusLineInput): Promise<string> {
  const { exitCode, stdout } = await runInAgentShell({
    command,
    cwd: input.cwd,
    shell: "bash",
    input: JSON.stringify(buildStatusLinePayload(input)),
    timeoutMs: TIMEOUT_MS,
    keepChars: KEEP_CHARS,
  });
  return exitCode === 0 ? stdout.trimEnd() : "";
}
