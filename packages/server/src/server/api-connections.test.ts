import { describe, expect, test } from "vitest";

import { listLocalModelRuntimes, listOpenAiCompatibleModels } from "./api-connections.js";

function jsonFetch(body: unknown, status = 200) {
  const calls: Array<{ url: string; headers: Record<string, string> }> = [];
  const fetchImpl = async (url: string, init?: RequestInit) => {
    calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
    return new Response(JSON.stringify(body), { status });
  };
  return { fetchImpl, calls };
}

describe("listOpenAiCompatibleModels", () => {
  test("reads the model list with the key", async () => {
    const { fetchImpl, calls } = jsonFetch({
      data: [
        { id: "qwen/qwen3-coder" },
        { id: "deepseek/deepseek-chat-v3" },
        { id: "qwen/qwen3-coder" },
      ],
    });
    const models = await listOpenAiCompatibleModels({
      baseUrl: "https://openrouter.ai/api/v1/",
      apiKey: "sk-test",
      fetchImpl,
    });
    expect(models).toEqual(["deepseek/deepseek-chat-v3", "qwen/qwen3-coder"]);
    expect(calls).toEqual([
      {
        url: "https://openrouter.ai/api/v1/models",
        headers: { accept: "application/json", authorization: "Bearer sk-test" },
      },
    ]);
  });

  test("sends no key when there is none", async () => {
    const { fetchImpl, calls } = jsonFetch({ models: [{ name: "gpt-oss:20b" }] });
    expect(
      await listOpenAiCompatibleModels({ baseUrl: "http://127.0.0.1:11434/v1", fetchImpl }),
    ).toEqual(["gpt-oss:20b"]);
    expect(calls[0]?.headers.authorization).toBeUndefined();
  });

  test("says when the key is refused", async () => {
    const { fetchImpl } = jsonFetch({ error: "bad key" }, 401);
    await expect(
      listOpenAiCompatibleModels({ baseUrl: "https://api.example.com/v1", apiKey: "x", fetchImpl }),
    ).rejects.toThrow("api.example.com did not accept the key.");
  });

  test("rejects an address that is not http or https", async () => {
    const { fetchImpl, calls } = jsonFetch({ data: [] });
    await expect(
      listOpenAiCompatibleModels({ baseUrl: "file:///etc/passwd", fetchImpl }),
    ).rejects.toThrow("https://");
    await expect(
      listOpenAiCompatibleModels({ baseUrl: "openrouter", fetchImpl }),
    ).rejects.toThrow();
    expect(calls).toEqual([]);
  });
});

describe("listLocalModelRuntimes", () => {
  test("asks only this PC, leaves out cloud models and reports running and stopped servers", async () => {
    const asked: string[] = [];
    const fetchImpl = async (url: string) => {
      asked.push(url);
      if (url.startsWith("http://127.0.0.1:11434/")) {
        return new Response(
          JSON.stringify({ data: [{ id: "qwen3-coder:30b" }, { id: "gpt-oss:120b-cloud" }] }),
        );
      }
      throw new TypeError("fetch failed");
    };
    const runtimes = await listLocalModelRuntimes({
      fetchImpl,
      isInstalled: async (executables) => executables.includes("lms"),
    });
    expect(asked.every((url) => url.startsWith("http://127.0.0.1:"))).toBe(true);
    expect(runtimes).toEqual([
      {
        id: "ollama",
        label: "Ollama",
        baseUrl: "http://127.0.0.1:11434/v1",
        installed: true,
        running: true,
        models: ["qwen3-coder:30b"],
      },
      {
        id: "lmstudio",
        label: "LM Studio",
        baseUrl: "http://127.0.0.1:1234/v1",
        installed: true,
        running: false,
        models: [],
      },
    ]);
  });
});
