import { describe, expect, it, vi } from "vitest";
import type { TFunction } from "i18next";
import { buildNetworkRequest } from "@ganger/protocol/network-request";
import { DEFAULT_NOTIFICATION_SETTINGS } from "@ganger/protocol/notification-settings";

vi.mock("expo-router", () => ({ router: { navigate: vi.fn() } }));

const { buildJobNotification, isEventEnabled } = await import("./model");
const { buildPermissionResponse } = await import("./actions");

// Renders a key with its values, so the tests read what each notification is made of.
const t = ((key: string, values?: Record<string, unknown>) =>
  values ? `${key} ${JSON.stringify(values)}` : key) as unknown as TFunction;

const base = {
  serverId: "srv",
  agentId: "agent",
  workspaceId: "ws",
  jobTitle: "Move to Node 22",
  projectName: "storefront",
  preview: null,
  permission: null,
  canMerge: true,
};

const nodeQuestion = {
  id: "perm-1",
  kind: "question",
  input: {
    questions: [
      {
        header: "Node",
        question: "Two tests use an API that Node 22 removed. Rewrite them, or keep Node 20?",
        multiSelect: false,
        options: [{ label: "Rewrite them" }, { label: "Keep Node 20" }],
      },
    ],
  },
};

describe("buildJobNotification", () => {
  it("asks a question with its options as buttons and a reply field", () => {
    const notification = buildJobNotification(
      { ...base, event: "needs-you", permission: nodeQuestion },
      t,
    );
    expect(notification.title).toBe('notify.needsYou {"job":"Move to Node 22"}');
    expect(notification.body).toContain("Node 22 removed");
    expect(notification.buttons.map((button) => [button.id, button.label])).toEqual([
      ["answer:0", "Rewrite them"],
      ["answer:1", "Keep Node 20"],
    ]);
    expect(notification.reply?.placeholder).toBe("notify.replyPlaceholder");
    expect(notification.data).toMatchObject({ agentId: "agent", permissionId: "perm-1" });
  });

  it("names the address an agent wants, and its button allows it once", () => {
    const permission = buildNetworkRequest({ id: "n", provider: "claude", host: "pypi.org" });
    const notification = buildJobNotification({ ...base, event: "needs-you", permission }, t);
    expect(notification.body).toBe('network.request.question {"host":"pypi.org"}');
    expect(notification.buttons[0]).toMatchObject({ id: "approve", label: "network.request.once" });
    expect(buildPermissionResponse(permission, { actionId: "approve" })).toEqual({
      behavior: "allow",
      selectedActionId: "network_once",
    });
  });

  it("offers Approve for a permission, and Answer opens the job", () => {
    const notification = buildJobNotification(
      {
        ...base,
        event: "needs-you",
        permission: { id: "perm-2", kind: "tool", title: "Run npm install" },
      },
      t,
    );
    expect(notification.body).toBe("Run npm install");
    expect(notification.buttons).toEqual([
      { id: "approve", label: "notify.approve", focus: false },
      { id: "open", label: "notify.answer", focus: true },
    ]);
    expect(notification.reply).toBeNull();
  });

  it("offers Review, and Approve and merge only for a job in its own worktree", () => {
    const ready = buildJobNotification({ ...base, event: "ready", preview: "Checks passed." }, t);
    expect(ready.body).toBe("Checks passed.");
    expect(ready.buttons.map((button) => button.id)).toEqual(["review", "merge"]);
    expect(
      buildJobNotification({ ...base, event: "ready", canMerge: false }, t).buttons.map(
        (button) => button.id,
      ),
    ).toEqual(["review"]);
  });

  it("names an untitled job", () => {
    expect(buildJobNotification({ ...base, event: "failed", jobTitle: null }, t).title).toBe(
      'notify.stopped {"job":"notify.untitledJob"}',
    );
  });
});

describe("isEventEnabled", () => {
  it("follows the settings, with merges off by default", () => {
    expect(isEventEnabled(DEFAULT_NOTIFICATION_SETTINGS, "needs-you")).toBe(true);
    expect(isEventEnabled(DEFAULT_NOTIFICATION_SETTINGS, "merged")).toBe(false);
    expect(
      isEventEnabled({ ...DEFAULT_NOTIFICATION_SETTINGS, jobReadyToReview: false }, "ready"),
    ).toBe(false);
  });
});

describe("buildPermissionResponse", () => {
  it("answers a question with the button's option or the typed reply", () => {
    expect(buildPermissionResponse(nodeQuestion, { actionId: "answer:1" })).toEqual({
      behavior: "allow",
      updatedInput: { ...nodeQuestion.input, answers: { Node: "Keep Node 20" } },
    });
    expect(
      buildPermissionResponse(nodeQuestion, { actionId: "reply", reply: " Use Node 22 " }),
    ).toMatchObject({ updatedInput: { answers: { Node: "Use Node 22" } } });
  });

  it("approves with the request's own allow choice", () => {
    expect(
      buildPermissionResponse(
        {
          id: "p",
          kind: "tool",
          actions: [
            { id: "deny", behavior: "deny" },
            { id: "allow-once", behavior: "allow" },
          ],
        },
        { actionId: "approve" },
      ),
    ).toEqual({ behavior: "allow", selectedActionId: "allow-once" });
  });

  it("leaves what it cannot answer to the job view", () => {
    expect(buildPermissionResponse({ id: "p", kind: "tool" }, { actionId: "reply" })).toBeNull();
  });
});
