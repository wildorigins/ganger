import { useSessionStore } from "@/stores/session-store";
import {
  getVoiceReadinessState,
  resolveVoiceUnavailableMessage,
  type VoiceReadinessMode,
} from "@/utils/server-info-capabilities";

/**
 * Whether the composer shows its microphone or voice mode. Neither shows until speech is set up in
 * Settings, so the button there is always one that works. Hosts that don't say keep the buttons.
 */
export function useVoiceOffered(serverId: string | undefined, mode: VoiceReadinessMode): boolean {
  return useSessionStore((state) => {
    const serverInfo = serverId ? state.sessions[serverId]?.serverInfo : null;
    if (getVoiceReadinessState({ serverInfo, mode })?.enabled === false) return false;
    return resolveVoiceUnavailableMessage({ serverInfo, mode }) === null;
  });
}
