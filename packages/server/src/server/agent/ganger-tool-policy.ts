import type { ProviderGangerToolsPolicy } from "@ganger/protocol/provider-config";

interface ProviderGangerToolSettings {
  gangerTools?: ProviderGangerToolsPolicy;
}

export function resolveGangerToolPolicy(
  providerId: string,
  providerSettings: Readonly<Record<string, ProviderGangerToolSettings>> | undefined,
): ProviderGangerToolsPolicy | undefined {
  return providerSettings?.[providerId]?.gangerTools;
}

export function isGangerToolEnabled(
  policy: ProviderGangerToolsPolicy | undefined,
  toolName: string,
): boolean {
  if (toolName === "speak") {
    return true;
  }
  if (!isGangerToolPolicyEnabled(policy)) {
    return false;
  }
  return !policy?.disabledTools?.includes(toolName);
}

export function isGangerToolPolicyEnabled(policy: ProviderGangerToolsPolicy | undefined): boolean {
  return policy?.enabled !== false;
}
