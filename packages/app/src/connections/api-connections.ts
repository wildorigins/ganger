import type { MutableDaemonConfig, MutableDaemonConfigPatch } from "@ganger/protocol/messages";

/**
 * An API key or local model connection is a Codex provider pointed at an
 * OpenAI-compatible address (see docs/custom-providers.md). Codex sends the
 * key from OPENAI_API_KEY and the requests to OPENAI_BASE_URL.
 */
export type ConnectionKind = "api_key" | "local";

export interface ApiConnection {
  providerId: string;
  kind: ConnectionKind;
  label: string;
  baseUrl: string;
  /** The address without its scheme, such as `openrouter.ai` or `localhost:11434`. */
  host: string;
  models: string[];
  hasKey: boolean;
}

export interface ApiServicePreset {
  id: string;
  label: string;
  baseUrl: string;
}

/** Services known to speak the Responses API that Codex needs. "custom" takes any address. */
export const API_SERVICE_PRESETS: readonly ApiServicePreset[] = [
  { id: "openrouter", label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1" },
  { id: "groq", label: "Groq", baseUrl: "https://api.groq.com/openai/v1" },
  { id: "custom", label: "Other service", baseUrl: "" },
];

/**
 * Local servers ignore the key, but Codex asks for its own sign-in unless one
 * is set, so a local connection carries a placeholder.
 */
export const LOCAL_PLACEHOLDER_KEY = "local";

/** Where the API key form starts: the connection being edited, or the service asked for. */
export function initialServiceFor(
  editing: ApiConnection | null,
  requestedService: string | undefined,
): { serviceId: string; baseUrl: string; models: { available: string[]; selected: string[] } } {
  if (editing) {
    const preset = API_SERVICE_PRESETS.find((candidate) => candidate.baseUrl === editing.baseUrl);
    return {
      serviceId: preset?.id ?? "custom",
      baseUrl: editing.baseUrl,
      models: { available: editing.models, selected: editing.models },
    };
  }
  const preset =
    API_SERVICE_PRESETS.find((candidate) => candidate.id === requestedService) ??
    API_SERVICE_PRESETS[0];
  return {
    serviceId: preset?.id ?? "custom",
    baseUrl: preset?.baseUrl ?? "",
    models: { available: [], selected: [] },
  };
}

/** The name a connection is saved under: the service's own name, or its address. */
export function connectionLabel(
  editing: ApiConnection | null,
  serviceId: string,
  baseUrl: string,
): string {
  if (editing) return editing.label;
  const preset = API_SERVICE_PRESETS.find((candidate) => candidate.id === serviceId);
  return preset && preset.id !== "custom" ? preset.label : displayHost(baseUrl);
}

interface ProviderConfigView {
  extends?: unknown;
  label?: unknown;
  env?: Record<string, unknown>;
  models?: Array<{ id?: unknown }>;
}

export function isLocalAddress(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname.replace(/^\[|\]$/g, "");
    return host === "localhost" || host === "::1" || host.startsWith("127.");
  } catch {
    return false;
  }
}

export function displayHost(baseUrl: string): string {
  try {
    const url = new URL(baseUrl);
    return isLocalAddress(baseUrl) ? `localhost:${url.port || "80"}` : url.host;
  } catch {
    return baseUrl;
  }
}

export function listApiConnections(config: MutableDaemonConfig | null): ApiConnection[] {
  const providers = (config?.providers ?? {}) as Record<string, ProviderConfigView>;
  const connections: ApiConnection[] = [];
  for (const [providerId, provider] of Object.entries(providers)) {
    const baseUrl = provider.env?.OPENAI_BASE_URL;
    if (provider.extends !== "codex" || typeof baseUrl !== "string" || !baseUrl) continue;
    const key = provider.env?.OPENAI_API_KEY;
    const local = isLocalAddress(baseUrl);
    connections.push({
      providerId,
      kind: local ? "local" : "api_key",
      label: typeof provider.label === "string" ? provider.label : providerId,
      baseUrl,
      host: displayHost(baseUrl),
      models: (provider.models ?? [])
        .map((model) => model.id)
        .filter((id): id is string => typeof id === "string"),
      hasKey: typeof key === "string" && key.length > 0 && key !== LOCAL_PLACEHOLDER_KEY,
    });
  }
  return connections.sort((a, b) => a.label.localeCompare(b.label));
}

/** A provider ID free in `taken`, such as `openrouter` or `openrouter-2`. */
export function connectionProviderId(label: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const slug =
    label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .replace(/^(\d)/, "p$1") || "connection";
  const base = /^[a-z]/.test(slug) ? slug : `p-${slug}`;
  if (!used.has(base)) return base;
  for (let suffix = 2; ; suffix += 1) {
    const candidate = `${base}-${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
}

export interface ConnectionDraft {
  providerId: string;
  kind: ConnectionKind;
  label: string;
  baseUrl: string;
  /** A new key, or null to keep the one already saved. */
  apiKey: string | null;
  models: string[];
}

export function buildConnectionPatch(draft: ConnectionDraft): MutableDaemonConfigPatch {
  if (draft.models.length === 0) throw new Error("Pick at least one model.");
  const env: Record<string, string> = { OPENAI_BASE_URL: draft.baseUrl.trim() };
  if (draft.kind === "local") env.OPENAI_API_KEY = LOCAL_PLACEHOLDER_KEY;
  else if (draft.apiKey !== null) env.OPENAI_API_KEY = draft.apiKey.trim();
  return {
    providers: {
      [draft.providerId]: {
        extends: "codex",
        label: draft.label,
        description: displayHost(draft.baseUrl),
        env,
        models: draft.models.map((id, index) => ({
          id,
          label: id,
          ...(index === 0 ? { isDefault: true } : {}),
        })),
      },
    },
  };
}
