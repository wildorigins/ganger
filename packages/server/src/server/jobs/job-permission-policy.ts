import path from "node:path";
import {
  classifyJobCommand,
  readJobPermissions,
  type JobAction,
  type JobPermissions,
} from "@ganger/protocol/jobs";
import type { AgentPermissionRequest, AgentPermissionResponse } from "../agent/agent-sdk-types.js";

export interface JobPermissionDecision {
  action: JobAction;
  response: AgentPermissionResponse | null;
}

function isInside(folder: string, filePath: string): boolean {
  const resolved = path.resolve(folder, filePath);
  const relative = path.relative(path.resolve(folder), resolved);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

/** The kind of action a request asks for, or null when it is not one the job's levels cover. */
export function jobActionFor(
  request: Pick<AgentPermissionRequest, "kind" | "detail">,
  cwd: string,
): JobAction | null {
  if (request.kind !== "tool") return null;
  const detail = request.detail;
  if (!detail) return null;
  switch (detail.type) {
    case "shell":
      return classifyJobCommand(detail.command);
    case "edit":
    case "write":
      // Edits outside the job's folder are not "its folder", so they stay with the user.
      return isInside(cwd, detail.filePath) ? "edit" : null;
    default:
      return null;
  }
}

/**
 * Answers a permission request from the job's own levels: Allowed lets it through, Never refuses
 * it, and Ask first (or anything the levels do not cover) leaves it for the user.
 */
export function decideJobPermission(input: {
  request: Pick<AgentPermissionRequest, "kind" | "detail">;
  labels: Record<string, string>;
  cwd: string;
  defaults?: JobPermissions;
}): JobPermissionDecision | null {
  const action = jobActionFor(input.request, input.cwd);
  if (!action) return null;
  const level = readJobPermissions(input.labels, input.defaults)[action];
  if (level === "allowed") return { action, response: { behavior: "allow" } };
  if (level === "never") {
    return {
      action,
      response: {
        behavior: "deny",
        message: `This job is not allowed to ${ACTION_PHRASES[action]}. Find another way, or ask the user to change what the job can do.`,
      },
    };
  }
  return { action, response: null };
}

const ACTION_PHRASES: Record<JobAction, string> = {
  edit: "edit files in its folder",
  run: "run commands",
  install: "install packages",
  commit: "commit to its branch",
  push: "push or open a pull request",
};
