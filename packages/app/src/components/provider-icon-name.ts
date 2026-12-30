import {
  BUILTIN_PROVIDER_ICON_NAMES,
  KNOWN_PROVIDER_ICON_NAMES,
} from "@ganger/protocol/provider-icon-names";

export type ProviderIconName =
  | { kind: "builtin"; id: string }
  | { kind: "catalog"; id: string }
  | { kind: "svg"; svg: string }
  | { kind: "bot" };

const BUILTIN_PROVIDER_IDS = new Set(BUILTIN_PROVIDER_ICON_NAMES);
const KNOWN_PROVIDER_IDS = new Set(KNOWN_PROVIDER_ICON_NAMES);

/**
 * The service behind a connection the user added. Its provider ID is made from the service's
 * name, with a number after it when that name was taken: `lm-studio`, `openrouter-2`.
 */
function connectionServiceId(provider: string): string {
  const service = provider.replace(/-\d+$/, "");
  return service === "lm-studio" ? "lmstudio" : service;
}

export function resolveProviderIconName(provider: string, iconSvg?: string): ProviderIconName {
  if (BUILTIN_PROVIDER_IDS.has(provider)) {
    return { kind: "builtin", id: provider };
  }
  if (iconSvg) {
    return { kind: "svg", svg: iconSvg };
  }
  if (KNOWN_PROVIDER_IDS.has(provider)) {
    return { kind: "catalog", id: provider };
  }
  const service = connectionServiceId(provider);
  if (service !== provider && BUILTIN_PROVIDER_IDS.has(service)) {
    return { kind: "builtin", id: service };
  }
  return { kind: "bot" };
}
