import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { afterEach, beforeEach, describe, expect, test } from "vitest";

import { createTestLogger } from "../../../test-utils/test-logger.js";
import type {
  AgentPermissionResponse,
  AgentSession,
  AgentStreamEvent,
} from "../agent-sdk-types.js";
import { GenericACPAgentClient } from "./generic-acp-agent.js";
import { parseGrokPrompt } from "./grok-prompts.js";

const DRINK = {
  question: "Tea or coffee?",
  options: [{ label: "Tea", description: "Hot leaves" }, { label: "Coffee" }],
  multiSelect: null,
};
const SNACKS = {
  question: "Which snacks?",
  options: [{ label: "Crisps" }, { label: "Nuts" }],
  multiSelect: true,
};

let dir: string;
let session: AgentSession | null = null;

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "ganger-grok-prompts-"));
});

afterEach(async () => {
  await session?.close();
  session = null;
  await rm(dir, { recursive: true, force: true });
});

describe("Grok's questions and plans", () => {
  test("a question reaches the user and the answer reaches Grok", async () => {
    const { request, reply } = await prompt("_x.ai/ask_user_question", { questions: [DRINK] });

    expect(request).toMatchObject({
      kind: "question",
      title: "Tea or coffee?",
      input: {
        questions: [
          {
            question: "Tea or coffee?",
            header: "Response",
            options: [{ label: "Tea", description: "Hot leaves" }, { label: "Coffee" }],
            multiSelect: false,
            allowOther: true,
          },
        ],
      },
    });
    expect(await reply(answered({ Response: "Water, please" }))).toEqual({
      outcome: "accepted",
      answers: { "Tea or coffee?": ["Water, please"] },
    });
  });

  test("several questions keep their own answers, typed ones included", async () => {
    const { reply } = await prompt("_x.ai/ask_user_question", { questions: [DRINK, SNACKS] });

    expect(
      await reply(answered({ "Question 1": "Tea", "Question 2": "Crisps, Nuts, Dates" })),
    ).toEqual({
      outcome: "accepted",
      answers: { "Tea or coffee?": ["Tea"], "Which snacks?": ["Crisps", "Nuts", "Dates"] },
    });
  });

  test("a dismissed question lets Grok carry on", async () => {
    const { reply } = await prompt("_x.ai/ask_user_question", { questions: [DRINK] });

    expect(await reply({ behavior: "deny", message: "Dismissed by user" })).toEqual({
      outcome: "cancelled",
    });
  });

  test("a plan waits for approval", async () => {
    const { request, reply } = await prompt("_x.ai/exit_plan_mode", { planContent: "Say hello" });

    expect(request).toMatchObject({ kind: "plan", input: { plan: "Say hello" } });
    expect(await reply({ behavior: "allow", selectedActionId: "accept" })).toEqual({
      outcome: "approved",
    });
  });

  test("turning a plan down keeps Grok planning", async () => {
    const { reply } = await prompt("_x.ai/exit_plan_mode", { planContent: "Say hello" });

    expect(await reply({ behavior: "deny", selectedActionId: "reject" })).toEqual({
      outcome: "cancelled",
    });
  });

  test("stopping the turn answers an open question", async () => {
    const { events, reply } = await prompt("_x.ai/ask_user_question", { questions: [DRINK] });

    expect(await reply(null)).toEqual({ outcome: "cancelled" });
    expect(session!.getPendingPermissions()).toEqual([]);
    expect(events.some((event) => event.type === "permission_resolved")).toBe(true);
  });

  test("a request Ganger does not know is refused, not left waiting", async () => {
    await open("_x.ai/something_new", {});
    const events = collect();
    await session!.startTurn("go");

    expect(await agentText(events)).toMatchObject({ error: { code: -32601 } });
  });
});

function answered(answers: Record<string, string>): AgentPermissionResponse {
  return { behavior: "allow", updatedInput: { answers } };
}

async function open(method: string, params: Record<string, unknown>): Promise<void> {
  const script = path.join(dir, "fake-grok.cjs");
  await writeFile(script, fakeGrok, "utf8");
  const client = new GenericACPAgentClient({
    logger: createTestLogger(),
    command: [process.execPath, script, JSON.stringify({ method, params })],
    waitForInitialCommands: false,
    extensionPromptParser: parseGrokPrompt,
  });
  session = await client.createSession({ provider: "acp", cwd: dir });
}

async function prompt(method: string, params: Record<string, unknown>) {
  await open(method, { toolCallId: "tool-1", ...params });
  const events = collect();
  await session!.startTurn("go");
  await expect.poll(() => session!.getPendingPermissions().length).toBe(1);
  const request = session!.getPendingPermissions()[0]!;
  return {
    events,
    request,
    reply: async (response: AgentPermissionResponse | null) => {
      if (response) await session!.respondToPermission(request.id, response);
      else await session!.interrupt();
      const text = (await agentText(events)) as { result: unknown };
      return text.result;
    },
  };
}

function collect(): AgentStreamEvent[] {
  const events: AgentStreamEvent[] = [];
  session!.subscribe((event) => events.push(event));
  return events;
}

async function agentText(events: AgentStreamEvent[]): Promise<unknown> {
  const text = () =>
    events
      .flatMap((event) =>
        event.type === "timeline" && event.item.type === "assistant_message"
          ? [event.item.text]
          : [],
      )
      .join("");
  await expect.poll(text).not.toBe("");
  return JSON.parse(text());
}

// Sends the request given on its command line, then says back the answer it got.
const fakeGrok = `
const request = JSON.parse(process.argv[2]);
const write = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
let promptId = null;
require("node:readline").createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.id === "ask" && !message.method) {
    const { result, error } = message;
    const text = JSON.stringify({ result, error });
    write({ method: "session/update", params: { sessionId: "s", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } } });
    write({ id: promptId, result: { stopReason: "end_turn" } });
  } else if (message.method === "initialize") {
    write({ id: message.id, result: { protocolVersion: 1, agentCapabilities: {} } });
  } else if (message.method === "session/new") {
    write({ id: message.id, result: { sessionId: "s" } });
  } else if (message.method === "session/prompt") {
    promptId = message.id;
    write({ id: "ask", method: request.method, params: { sessionId: "s", ...request.params } });
  }
});
`;
