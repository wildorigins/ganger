import { createRequire } from "node:module";

/**
 * Where API keys live. The system keyring (Secret Service on Linux, such as
 * KWallet or GNOME Keyring; Keychain on macOS; Credential Manager on Windows)
 * when there is one, otherwise config.json, which only the user can read.
 */
export type SecretStorageKind = "keyring" | "config";

export interface SecretStore {
  readonly kind: SecretStorageKind;
  get(account: string): string | null;
  /** False when the keyring would not take it; the caller keeps it in config.json. */
  set(account: string, value: string): boolean;
  delete(account: string): void;
}

/** What config.json holds in place of a key that is in the keyring. */
export const KEYRING_PLACEHOLDER = "ganger-keyring:";

const SERVICE = "io.wildos.ganger";

/** Environment variables of a provider that hold a key. */
export const SECRET_ENV_KEYS = ["OPENAI_API_KEY", "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN"];

interface KeyringEntry {
  getPassword(): string | null;
  setPassword(password: string): void;
  deletePassword(): boolean;
}

type EntryConstructor = new (
  service: string,
  account: string,
  options?: { linux?: { store?: "secret-service" | "keyutils" } },
) => KeyringEntry;

const configStore: SecretStore = {
  kind: "config",
  get: () => null,
  set: () => false,
  delete: () => undefined,
};

function loadEntry(): EntryConstructor | null {
  try {
    const require = createRequire(import.meta.url);
    return (require("@napi-rs/keyring") as { Entry: EntryConstructor }).Entry;
  } catch {
    return null;
  }
}

/**
 * Opens the system keyring and checks it works by writing, reading and
 * deleting a test entry. On Linux only the Secret Service counts: the kernel
 * keyring forgets everything at reboot.
 */
export function openKeyringStore(): SecretStore {
  const Entry = loadEntry();
  if (!Entry) return configStore;
  const entry = (account: string) =>
    new Entry(SERVICE, account, { linux: { store: "secret-service" } });
  try {
    const probe = entry("availability-check");
    probe.setPassword("ok");
    const read = probe.getPassword();
    probe.deletePassword();
    if (read !== "ok") return configStore;
  } catch {
    return configStore;
  }
  return {
    kind: "keyring",
    get: (account) => {
      try {
        return entry(account).getPassword();
      } catch {
        return null;
      }
    },
    set: (account, value) => {
      try {
        entry(account).setPassword(value);
        return true;
      } catch {
        return false;
      }
    },
    delete: (account) => {
      try {
        entry(account).deletePassword();
      } catch {
        // Already gone, or the keyring is locked: nothing more to do here.
      }
    },
  };
}

let store: SecretStore | null = null;

export function getSecretStore(): SecretStore {
  if (!store) {
    store = process.env.GANGER_SECRET_STORE === "config" ? configStore : openKeyringStore();
  }
  return store;
}

export function setSecretStore(next: SecretStore | null): void {
  store = next;
}

export function providerSecretAccount(providerId: string, envKey: string): string {
  return `provider/${providerId}/${envKey}`;
}
