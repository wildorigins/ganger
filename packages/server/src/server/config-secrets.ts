import {
  KEYRING_PLACEHOLDER,
  SECRET_ENV_KEYS,
  getSecretStore,
  providerSecretAccount,
  type SecretStore,
} from "./secret-store.js";

interface ProviderEnvHolder {
  env?: Record<string, string>;
}

interface ConfigWithProviders {
  agents?: { providers?: Record<string, ProviderEnvHolder> };
}

/** Accounts whose key this process read from or wrote to the keyring. */
const heldInKeyring = new Set<string>();

/** Local model servers ignore the key; this stand-in stays in the file. */
const NOT_A_SECRET = new Set(["", "local", KEYRING_PLACEHOLDER]);

function providersOf(config: object): Record<string, ProviderEnvHolder> {
  return (config as ConfigWithProviders).agents?.providers ?? {};
}

/** Puts keys from the keyring back where config.json holds their placeholder. */
export function hydrateConfigSecrets<T extends object>(
  config: T,
  store: SecretStore = getSecretStore(),
): T {
  for (const [providerId, provider] of Object.entries(providersOf(config))) {
    const env = provider.env;
    if (!env) continue;
    for (const key of SECRET_ENV_KEYS) {
      if (env[key] !== KEYRING_PLACEHOLDER) continue;
      const account = providerSecretAccount(providerId, key);
      const secret = store.get(account);
      if (secret === null) {
        delete env[key];
        continue;
      }
      env[key] = secret;
      heldInKeyring.add(account);
    }
  }
  return config;
}

/**
 * The config as it should be written: each key moved into the keyring and
 * replaced by a placeholder. A key the keyring will not take stays in the file.
 */
export function storeConfigSecrets<T extends object>(
  config: T,
  store: SecretStore = getSecretStore(),
): T {
  if (store.kind !== "keyring") return config;
  const copy = structuredClone(config);
  for (const [providerId, provider] of Object.entries(providersOf(copy))) {
    const env = provider.env;
    if (!env) continue;
    for (const key of SECRET_ENV_KEYS) {
      const value = env[key];
      if (value === undefined || NOT_A_SECRET.has(value)) continue;
      const account = providerSecretAccount(providerId, key);
      if (store.set(account, value)) {
        env[key] = KEYRING_PLACEHOLDER;
        heldInKeyring.add(account);
      }
    }
  }
  return copy;
}

export function deleteProviderSecrets(
  providerIds: readonly string[],
  store: SecretStore = getSecretStore(),
): void {
  for (const providerId of providerIds) {
    for (const key of SECRET_ENV_KEYS) {
      const account = providerSecretAccount(providerId, key);
      if (store.kind === "keyring") store.delete(account);
      heldInKeyring.delete(account);
    }
  }
}

/**
 * The provider settings sent to apps: a key held in the keyring is shown as
 * the placeholder, so it never leaves this PC through the app connection.
 */
export function maskKeyringSecrets<T extends Record<string, unknown>>(providers: T): T {
  let masked: Record<string, unknown> | null = null;
  for (const [providerId, provider] of Object.entries(providers)) {
    const env = (provider as ProviderEnvHolder | undefined)?.env;
    if (!env) continue;
    for (const key of SECRET_ENV_KEYS) {
      if (env[key] === undefined || !heldInKeyring.has(providerSecretAccount(providerId, key))) {
        continue;
      }
      masked ??= { ...providers };
      const current = masked[providerId] as ProviderEnvHolder;
      masked[providerId] = { ...current, env: { ...current.env, [key]: KEYRING_PLACEHOLDER } };
    }
  }
  return (masked ?? providers) as T;
}
