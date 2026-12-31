import { useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { create } from "zustand";
import type { JobMove, ShareState, SharingSettings } from "@ganger/protocol/share";
import { useToast } from "@/contexts/toast-api-context";
import { useLocalDaemonServerId } from "@/hooks/use-is-local-daemon";
import {
  getHostRuntimeStore,
  useHostRuntimeClient,
  useHostRuntimeIsConnected,
  useHosts,
} from "@/runtime/host-runtime";
import { useHostFeature } from "@/runtime/host-features";
import { useSessionStore } from "@/stores/session-store";
import { toErrorMessage } from "@/utils/error-messages";

interface SharingStore {
  state: ShareState | null;
  /** Moves asked for here, shown until a PC reports on them itself. */
  asked: Record<string, JobMove>;
  /** The job whose panel is open. */
  openJobId: string | null;
  comparedJobId: string | null;
  /** Jobs whose two versions the user will look at later, until Ganger starts again. */
  later: readonly string[];
}

export const useSharingStore = create<SharingStore>(() => ({
  state: null,
  asked: {},
  openJobId: null,
  comparedJobId: null,
  later: [],
}));

export function openJobPlace(agentId: string): void {
  useSharingStore.setState({ openJobId: agentId });
}

export function closeJobPlace(): void {
  useSharingStore.setState({ openJobId: null });
}

/** This PC's Ganger: the desktop app's own, or the first one a browser knows that shares jobs. */
function useSharingHostId(): string | null {
  const local = useLocalDaemonServerId();
  const hosts = useHosts();
  const sharing = useSessionStore(
    (state) =>
      hosts.find((host) => state.sessions[host.serverId]?.serverInfo?.features?.jobSharing)
        ?.serverId ?? null,
  );
  return local ?? sharing;
}

/** Follows the linked PCs and their jobs. Mounted once, by SharingHost. */
export function useSharingFeed(): void {
  const serverId = useSharingHostId() ?? "";
  const client = useHostRuntimeClient(serverId);
  const connected = useHostRuntimeIsConnected(serverId);
  const supported = useHostFeature(serverId, "jobSharing");
  useEffect(() => {
    if (!client || !connected || !supported) return;
    const observation = client.observeSharing();
    const apply = (state: ShareState) => useSharingStore.setState({ state });
    const unsubscribe = observation.subscribe({
      snapshot: (snapshot) => apply(snapshot.state),
      update: (message) => {
        if (message.type === "share.state.changed") apply(message.payload.state);
      },
    });
    void observation.ready.catch(() => undefined);
    return () => {
      unsubscribe();
      void observation.release();
    };
  }, [client, connected, supported]);
}

/** Null until there is another PC, so a single PC looks as it always did. */
export function useSharing(): ShareState | null {
  const state = useSharingStore((store) => store.state);
  const asked = useSharingStore((store) => store.asked);
  return useMemo(() => {
    if (!state || state.peers.length === 0) return null;
    const waiting = Object.values(asked).filter(
      (move) => !state.moves.some((entry) => entry.agentId === move.agentId),
    );
    return waiting.length > 0 ? { ...state, moves: [...state.moves, ...waiting] } : state;
  }, [asked, state]);
}

async function whileAsked(move: JobMove, run: () => Promise<void>): Promise<void> {
  useSharingStore.setState((store) => ({ asked: { ...store.asked, [move.agentId]: move } }));
  try {
    await run();
  } finally {
    useSharingStore.setState((store) => {
      const { [move.agentId]: _done, ...asked } = store.asked;
      return { asked };
    });
  }
}

export interface JobToMove {
  agentId: string;
  serverId: string;
}

/** Moving is asked of the PC that has the job. It keeps the job if anything goes wrong. */
export function useMoveJob() {
  const { t } = useTranslation();
  const toast = useToast();
  const move = useCallback(
    async (job: JobToMove, to: { serverId: string; name: string }): Promise<boolean> => {
      const { state } = useSharingStore.getState();
      const client = getHostRuntimeStore().getClient(job.serverId);
      if (!state || !client) {
        toast.error(t("sharing.move.outOfReach"));
        return false;
      }
      const leaves = job.serverId === state.self.serverId;
      const from = state.peers.find((peer) => peer.serverId === job.serverId);
      try {
        await whileAsked(
          {
            agentId: job.agentId,
            peerName: leaves ? to.name : (from?.name ?? ""),
            direction: leaves ? "to" : "from",
            phase: "finishing",
            fromCopy: false,
          },
          () => client.moveJob(job.agentId, to.serverId),
        );
        return true;
      } catch (error) {
        toast.error(toErrorMessage(error));
        return false;
      }
    },
    [t, toast],
  );
  const moveJob = useCallback(
    async (job: JobToMove, to: { serverId: string; name: string }) => {
      if (await move(job, to)) toast.show(t("sharing.move.done", { name: to.name }));
    },
    [move, t, toast],
  );
  const carryOn = useCallback(
    async (job: JobToMove) => {
      const { state } = useSharingStore.getState();
      const client = state ? getHostRuntimeStore().getClient(state.self.serverId) : null;
      if (!state || !client) return;
      try {
        await whileAsked(
          {
            agentId: job.agentId,
            peerName: state.peers.find((peer) => peer.serverId === job.serverId)?.name ?? "",
            direction: "from",
            phase: "finishing",
            fromCopy: true,
          },
          () => client.carryOnJob(job.agentId),
        );
        toast.show(t("sharing.move.carriedOn", { name: state.self.name }));
      } catch (error) {
        toast.error(toErrorMessage(error));
      }
    },
    [t, toast],
  );
  return { move, moveJob, carryOn };
}

export function useSharingSettings() {
  const toast = useToast();
  const state = useSharingStore((store) => store.state);
  const save = useCallback(
    async (patch: Partial<SharingSettings>) => {
      const before = useSharingStore.getState().state;
      const client = before ? getHostRuntimeStore().getClient(before.self.serverId) : null;
      if (!before || !client) return;
      const show = (settings: SharingSettings) =>
        useSharingStore.setState((store) =>
          store.state ? { state: { ...store.state, settings } } : store,
        );
      show({ ...before.settings, ...patch });
      try {
        show(await client.setSharingSettings(patch));
      } catch (error) {
        show(before.settings);
        toast.error(toErrorMessage(error));
      }
    },
    [toast],
  );
  return { state, save };
}
