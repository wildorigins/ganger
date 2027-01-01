import { describe, expect, test, vi } from "vitest";

import { NetworkAsks, canAskFor, type NetworkAnswer } from "./network-asks.js";

const HOLD_MS = 40;

function setup(options: { working?: boolean } = {}) {
  const questions: Array<{
    agentId: string;
    host: string;
    answer: (answer: NetworkAnswer) => Promise<void>;
    withdrawn: boolean;
  }> = [];
  const allowAlways = vi.fn(async (_host: string) => undefined);
  const held: string[] = [];
  let now = 0;
  const asks = new NetworkAsks({
    raise: (agentId, host, answer) => {
      const question = { agentId, host, answer, withdrawn: false };
      questions.push(question);
      return { withdraw: () => (question.withdrawn = true) };
    },
    allowAlways,
    isWorking: () => options.working ?? true,
    onHoldChanged: (agentId) => held.push(agentId),
    holdMs: HOLD_MS,
    idleGrantMs: 1000,
    now: () => now,
  });
  const ask = (agentId: string, host: string, signal = new AbortController().signal) =>
    asks.ask(agentId, host, signal);
  return { asks, ask, held, questions, allowAlways, wait: (ms: number) => (now += ms) };
}

describe("asking about an address", () => {
  test("says until when the agent waits, and that it waits no longer", async () => {
    const { asks, ask, questions, held: changes } = setup();
    const held = ask("a", "pypi.org");
    expect(asks.holdUntil("a", "pypi.org")).toBe(HOLD_MS);
    expect(asks.holdUntil("b", "pypi.org")).toBeNull();
    expect(await held).toBe(false);
    expect(asks.holdUntil("a", "pypi.org")).toBeNull();
    expect(changes).toEqual(["a", "a"]);
    // The question stays, and its answer counts for the next try.
    await questions[0]?.answer("once");
    expect(await ask("a", "pypi.org")).toBe(true);
  });

  test("holds every request behind one question and lets them through together", async () => {
    const { ask, questions } = setup();
    const held = [ask("a", "pypi.org"), ask("a", "pypi.org"), ask("a", "pypi.org")];
    expect(questions).toHaveLength(1);
    await questions[0]?.answer("once");
    expect(await Promise.all(held)).toEqual([true, true, true]);
  });

  test("allow once is for that agent and ends with its turn", async () => {
    const { asks, ask, questions, allowAlways } = setup();
    const held = ask("a", "pypi.org");
    await questions[0]?.answer("once");
    await held;
    expect(asks.isGranted("a", "pypi.org")).toBe(true);
    expect(asks.isGranted("b", "pypi.org")).toBe(false);
    expect(asks.isGranted("a", "files.pypi.org")).toBe(false);
    expect(allowAlways).not.toHaveBeenCalled();
    asks.turnEnded("a");
    expect(asks.isGranted("a", "pypi.org")).toBe(false);
  });

  test("allow once lasts a while when no turn was running", async () => {
    const { asks, ask, questions, wait } = setup({ working: false });
    const held = ask("a", "pypi.org");
    await questions[0]?.answer("once");
    await held;
    wait(999);
    expect(asks.isGranted("a", "pypi.org")).toBe(true);
    wait(1);
    expect(asks.isGranted("a", "pypi.org")).toBe(false);
  });

  test("always allow saves the address, and a failed save leaves the question open", async () => {
    const { ask, questions, allowAlways } = setup();
    allowAlways.mockRejectedValueOnce(new Error("disk full"));
    const held = ask("a", "pypi.org");
    await expect(questions[0]?.answer("always")).rejects.toThrow("disk full");
    await questions[0]?.answer("always");
    expect(await held).toBe(true);
    expect(allowAlways).toHaveBeenLastCalledWith("pypi.org");
  });

  test("no is remembered for the chat, for that agent only", async () => {
    const { asks, ask, questions } = setup();
    const held = ask("a", "pypi.org");
    await questions[0]?.answer("deny");
    expect(await held).toBe(false);
    asks.turnEnded("a");
    expect(await ask("a", "pypi.org")).toBe(false);
    expect(questions).toHaveLength(1);
    const other = ask("b", "pypi.org");
    expect(questions).toHaveLength(2);
    asks.forget("b");
    expect(await other).toBe(false);
  });

  test("refuses when the time is up, and a late answer counts for the next try", async () => {
    const { asks, ask, questions } = setup();
    expect(await ask("a", "pypi.org")).toBe(false);
    expect(questions[0]?.withdrawn).toBe(false);
    // Not held a second time while the question is still up.
    const started = Date.now();
    expect(await ask("a", "pypi.org")).toBe(false);
    expect(Date.now() - started).toBeLessThan(HOLD_MS);
    expect(questions).toHaveLength(1);
    await questions[0]?.answer("once");
    expect(await ask("a", "pypi.org")).toBe(true);
    expect(asks.isGranted("a", "pypi.org")).toBe(true);
  });

  test("keeps three questions open per agent at most", async () => {
    const { asks, ask, questions } = setup();
    const held = ["one.dev", "two.dev", "three.dev"].map((host) => ask("a", host));
    expect(await ask("a", "four.dev")).toBe(false);
    expect(questions).toHaveLength(3);
    void ask("b", "four.dev");
    expect(questions).toHaveLength(4);
    asks.close();
    expect(await Promise.all(held)).toEqual([false, false, false]);
    expect(questions.every((question) => question.withdrawn)).toBe(true);
  });

  test("takes a question back when the list answers it", async () => {
    const { asks, ask, questions } = setup();
    const held = [ask("a", "on.dev"), ask("a", "off.dev"), ask("a", "still.dev")];
    const states: Record<string, "allowed" | "off"> = { "on.dev": "allowed", "off.dev": "off" };
    asks.listChanged((host) => states[host] ?? "unknown");
    expect(await Promise.all(held.slice(0, 2))).toEqual([true, false]);
    expect(questions.map((question) => question.withdrawn)).toEqual([true, true, false]);
    asks.close();
  });

  test("lets go of a request whose caller has gone, and keeps the question", async () => {
    const { ask, questions } = setup();
    const gone = new AbortController();
    const held = ask("a", "pypi.org", gone.signal);
    gone.abort();
    expect(await held).toBe(false);
    expect(questions[0]?.withdrawn).toBe(false);
  });

  test.each([
    "localhost",
    "db.localhost",
    "127.0.0.1",
    "127.1",
    "0x7f000001",
    "2130706433",
    "0.0.0.0",
    "169.254.169.254",
    "::1",
    "::ffff:127.0.0.1",
    "fe80::1",
    "*.example.com",
    "pypi.org\nGET /",
    `${"a".repeat(254)}.com`,
  ])("never asks about %s", async (host) => {
    const { ask, questions } = setup();
    expect(await ask("a", host)).toBe(false);
    expect(questions).toEqual([]);
  });

  test("asks about ordinary names and addresses", () => {
    for (const host of ["pypi.org", "xn--pypi-4ve.org", "192.168.1.20", "8.8.8.8"]) {
      expect(canAskFor(host), host).toBe(true);
    }
  });
});
