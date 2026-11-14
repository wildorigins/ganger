import { describe, expect, it } from "vitest";
import { JOB_LABELS } from "@ganger/protocol/jobs";
import { decideJobPermission } from "./job-permission-policy.js";

const cwd = "/home/dan/booking-app";

function shell(command: string) {
  return { kind: "tool" as const, detail: { type: "shell" as const, command } };
}

describe("decideJobPermission", () => {
  it("lets edits in the job's folder through and leaves commands for the user by default", () => {
    const edit = decideJobPermission({
      request: {
        kind: "tool",
        detail: { type: "edit", filePath: "src/settings.ts", oldString: "", newString: "" },
      },
      labels: {},
      cwd,
    });
    expect(edit).toEqual({ action: "edit", response: { behavior: "allow" } });
    expect(decideJobPermission({ request: shell("npm test"), labels: {}, cwd })).toEqual({
      action: "run",
      response: null,
    });
  });

  it("refuses what the job may never do, with a reason the agent can act on", () => {
    const decision = decideJobPermission({ request: shell("git push"), labels: {}, cwd });
    expect(decision?.action).toBe("push");
    expect(decision?.response).toMatchObject({ behavior: "deny" });
  });

  it("follows the levels set on the job", () => {
    const labels = { [JOB_LABELS.permission("install")]: "allowed" };
    expect(
      decideJobPermission({ request: shell("npm install date-fns"), labels, cwd })?.response,
    ).toEqual({ behavior: "allow" });
  });

  it("leaves questions, plans and edits outside the folder with the user", () => {
    expect(decideJobPermission({ request: { kind: "question" }, labels: {}, cwd })).toBeNull();
    expect(
      decideJobPermission({
        request: {
          kind: "tool",
          detail: { type: "write", filePath: "/etc/hosts", content: "" },
        },
        labels: {},
        cwd,
      }),
    ).toBeNull();
  });
});
