import { describe, expect, test } from "vitest";

import {
  deleteProviderSecrets,
  hydrateConfigSecrets,
  maskKeyringSecrets,
  storeConfigSecrets,
} from "./config-secrets.js";
import { KEYRING_PLACEHOLDER, type SecretStore } from "./secret-store.js";

function memoryKeyring(options: { refuse?: boolean } = {}) {
  const entries = new Map<string, string>();
  const store: SecretStore = {
    kind: "keyring",
    get: (account) => entries.get(account) ?? null,
    set: (account, value) => {
      if (options.refuse) return false;
      entries.set(account, value);
      return true;
    },
    delete: (account) => {
      entries.delete(account);
    },
  };
  return { store, entries };
}

function config(env: Record<string, string>) {
  return { agents: { providers: { openrouter: { extends: "codex", env } } } };
}

describe("API keys and the keyring", () => {
  test("a key moves to the keyring and config.json keeps a placeholder", () => {
    const { store, entries } = memoryKeyring();
    const original = config({
      OPENAI_BASE_URL: "https://openrouter.ai/api/v1",
      OPENAI_API_KEY: "sk-1",
    });
    const written = storeConfigSecrets(original, store);
    expect(written.agents.providers.openrouter.env).toEqual({
      OPENAI_BASE_URL: "https://openrouter.ai/api/v1",
      OPENAI_API_KEY: KEYRING_PLACEHOLDER,
    });
    expect(original.agents.providers.openrouter.env.OPENAI_API_KEY).toBe("sk-1");
    expect(entries.get("provider/openrouter/OPENAI_API_KEY")).toBe("sk-1");

    const read = hydrateConfigSecrets(structuredClone(written), store);
    expect(read.agents.providers.openrouter.env.OPENAI_API_KEY).toBe("sk-1");
  });

  test("the key is masked for apps when it is held in the keyring", () => {
    const { store } = memoryKeyring();
    storeConfigSecrets(config({ OPENAI_API_KEY: "sk-2" }), store);
    const providers = { openrouter: { env: { OPENAI_API_KEY: "sk-2", OPENAI_BASE_URL: "x" } } };
    expect(maskKeyringSecrets(providers)).toEqual({
      openrouter: { env: { OPENAI_API_KEY: KEYRING_PLACEHOLDER, OPENAI_BASE_URL: "x" } },
    });
    expect(providers.openrouter.env.OPENAI_API_KEY).toBe("sk-2");
  });

  test("without a keyring, or when it refuses, the key stays in config.json", () => {
    const original = config({ OPENAI_API_KEY: "sk-3" });
    const fileStore: SecretStore = {
      kind: "config",
      get: () => null,
      set: () => false,
      delete: () => undefined,
    };
    expect(storeConfigSecrets(original, fileStore)).toBe(original);
    const refusing = memoryKeyring({ refuse: true });
    expect(
      storeConfigSecrets(original, refusing.store).agents.providers.openrouter.env.OPENAI_API_KEY,
    ).toBe("sk-3");
  });

  test("a local model's stand-in key is not a secret", () => {
    const { store, entries } = memoryKeyring();
    const written = storeConfigSecrets(config({ OPENAI_API_KEY: "local" }), store);
    expect(written.agents.providers.openrouter.env.OPENAI_API_KEY).toBe("local");
    expect(entries.size).toBe(0);
  });

  test("removing a provider deletes its key, and a missing key is dropped on read", () => {
    const { store, entries } = memoryKeyring();
    storeConfigSecrets(config({ OPENAI_API_KEY: "sk-4" }), store);
    deleteProviderSecrets(["openrouter"], store);
    expect(entries.size).toBe(0);
    const read = hydrateConfigSecrets(config({ OPENAI_API_KEY: KEYRING_PLACEHOLDER }), store);
    expect(read.agents.providers.openrouter.env).toEqual({});
  });
});
