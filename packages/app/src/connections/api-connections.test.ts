import { describe, expect, it } from "vitest";
import type { MutableDaemonConfig } from "@ganger/protocol/messages";
import {
  buildConnectionPatch,
  connectionLabel,
  connectionProviderId,
  displayHost,
  initialServiceFor,
  listApiConnections,
  type ApiConnection,
} from "./api-connections";

function configWith(providers: Record<string, unknown>): MutableDaemonConfig {
  return { providers } as unknown as MutableDaemonConfig;
}

describe("listApiConnections", () => {
  it("finds Codex providers with their own address, and sorts local ones apart", () => {
    const connections = listApiConnections(
      configWith({
        claude: { enabled: true },
        "my-claude": { extends: "claude", label: "Mine", env: { ANTHROPIC_BASE_URL: "x" } },
        openrouter: {
          extends: "codex",
          label: "OpenRouter",
          env: { OPENAI_BASE_URL: "https://openrouter.ai/api/v1", OPENAI_API_KEY: "sk-1" },
          models: [{ id: "qwen/qwen3-coder" }, { id: "deepseek/deepseek-chat-v3" }],
        },
        ollama: {
          extends: "codex",
          label: "Ollama",
          env: { OPENAI_BASE_URL: "http://127.0.0.1:11434/v1", OPENAI_API_KEY: "local" },
          models: [{ id: "gpt-oss:20b" }],
        },
      }),
    );
    expect(connections).toEqual([
      {
        providerId: "ollama",
        kind: "local",
        label: "Ollama",
        baseUrl: "http://127.0.0.1:11434/v1",
        host: "localhost:11434",
        models: ["gpt-oss:20b"],
        hasKey: false,
      },
      {
        providerId: "openrouter",
        kind: "api_key",
        label: "OpenRouter",
        baseUrl: "https://openrouter.ai/api/v1",
        host: "openrouter.ai",
        models: ["qwen/qwen3-coder", "deepseek/deepseek-chat-v3"],
        hasKey: true,
      },
    ]);
  });

  it("is empty without a config", () => {
    expect(listApiConnections(null)).toEqual([]);
  });
});

describe("connectionProviderId", () => {
  it("makes a provider ID that is free", () => {
    expect(connectionProviderId("OpenRouter", ["claude"])).toBe("openrouter");
    expect(connectionProviderId("OpenRouter", ["openrouter", "openrouter-2"])).toBe("openrouter-3");
    expect(connectionProviderId("LM Studio", [])).toBe("lm-studio");
    expect(connectionProviderId("42 Labs", [])).toBe("p42-labs");
    expect(connectionProviderId("!!!", [])).toBe("connection");
  });
});

describe("buildConnectionPatch", () => {
  it("writes a Codex provider with the address, key and picked models", () => {
    expect(
      buildConnectionPatch({
        providerId: "openrouter",
        kind: "api_key",
        label: "OpenRouter",
        baseUrl: " https://openrouter.ai/api/v1 ",
        apiKey: " sk-2 ",
        models: ["qwen/qwen3-coder", "moonshotai/kimi-k2"],
      }),
    ).toEqual({
      providers: {
        openrouter: {
          extends: "codex",
          label: "OpenRouter",
          description: "openrouter.ai",
          env: { OPENAI_BASE_URL: "https://openrouter.ai/api/v1", OPENAI_API_KEY: "sk-2" },
          models: [
            { id: "qwen/qwen3-coder", label: "qwen/qwen3-coder", isDefault: true },
            { id: "moonshotai/kimi-k2", label: "moonshotai/kimi-k2" },
          ],
        },
      },
    });
  });

  it("keeps the saved key when none is typed", () => {
    const patch = buildConnectionPatch({
      providerId: "openrouter",
      kind: "api_key",
      label: "OpenRouter",
      baseUrl: "https://openrouter.ai/api/v1",
      apiKey: null,
      models: ["a"],
    });
    expect(patch.providers?.openrouter).toMatchObject({
      env: { OPENAI_BASE_URL: "https://openrouter.ai/api/v1" },
    });
    const saved = patch.providers?.openrouter as { env?: Record<string, string> } | undefined;
    expect(saved?.env?.OPENAI_API_KEY).toBeUndefined();
  });

  it("refuses a connection without models", () => {
    expect(() =>
      buildConnectionPatch({
        providerId: "x",
        kind: "local",
        label: "X",
        baseUrl: "http://127.0.0.1:1234/v1",
        apiKey: null,
        models: [],
      }),
    ).toThrow();
  });

  it("shows local addresses as localhost", () => {
    expect(displayHost("http://127.0.0.1:1234/v1")).toBe("localhost:1234");
    expect(displayHost("https://api.groq.com/openai/v1")).toBe("api.groq.com");
  });
});

describe("the API key form", () => {
  const saved: ApiConnection = {
    providerId: "groq",
    kind: "api_key",
    label: "Groq",
    baseUrl: "https://api.groq.com/openai/v1",
    host: "api.groq.com",
    models: ["openai/gpt-oss-120b"],
    hasKey: true,
  };

  it("starts from the requested service, or the first one", () => {
    expect(initialServiceFor(null, "custom")).toMatchObject({ serviceId: "custom", baseUrl: "" });
    expect(initialServiceFor(null, undefined)).toMatchObject({
      serviceId: "openrouter",
      baseUrl: "https://openrouter.ai/api/v1",
    });
  });

  it("starts an edit from what was saved", () => {
    expect(initialServiceFor(saved, undefined)).toEqual({
      serviceId: "groq",
      baseUrl: "https://api.groq.com/openai/v1",
      models: { available: ["openai/gpt-oss-120b"], selected: ["openai/gpt-oss-120b"] },
    });
  });

  it("names a custom service after its address", () => {
    expect(connectionLabel(null, "openrouter", "https://openrouter.ai/api/v1")).toBe("OpenRouter");
    expect(connectionLabel(null, "custom", "https://llm.example.org/v1")).toBe("llm.example.org");
    expect(connectionLabel(saved, "custom", "https://x.example/v1")).toBe("Groq");
  });
});
