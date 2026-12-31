import { useCallback, useEffect, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { create } from "zustand";
import type { JobMove, ShareState, SharingSettings } from "@ganger/protocol/share";
import type { BoardJob } from "@/board/board-model";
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
  /**
   * Moves asked for here, with the job as it was. Its card stays as it is until the job is there,
   * since for a moment neither PC lists it, or it is listed as only just starting.
   */
  asked: Record<string, { move: JobMove; job: BoardJob }>;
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
    const waiting = Object.values(asked)
      .map(({ move }) => move)
      .filter((move) => !state.moves.some((entry) => entry.agentId === move.agentId));
    return waiting.length > 0 ? { ...state, moves: [...state.moves, ...waiting] } : state;
  }, [asked, state]);
}

/** Jobs as they were when their move was asked for, by agent id. */
export function useMovingJobs(): ReadonlyMap<string, BoardJob> {
  const asked = useSharingStore((store) => store.asked);
  return useMemo(() => new Map(Object.entries(asked).map(([id, { job }]) => [id, job])), [asked]);
}

const ARRIVES_WITHIN_MS = 5_000;

function isListed(agentId: string, serverId: string): boolean {
  const agent = useSessionStore.getState().sessions[serverId]?.agents.get(agentId);
  return agent !== undefined && !agent.archivedAt && agent.status !== "initializing";
}

/** Resolves once the PC lists the job as more than starting, or after a few seconds anyway. */
async function untilListed(agentId: string, serverId: string): Promise<void> {
  if (isListed(agentId, serverId)) return;
  let stop = () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    new Promise<void>((resolve) => {
      stop = useSessionStore.subscribe(() => {
        if (isListed(agentId, serverId)) resolve();
      });
    }),
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, ARRIVES_WITHIN_MS);
    }),
  ]);
  stop();
  clearTimeout(timer);
}

async function whileAsked(
  job: BoardJob,
  toServerId: string,
  details: Omit<JobMove, "agentId" | "phase">,
  run: () => Promise<void>,
): Promise<void> {
  const move: JobMove = { ...details, agentId: job.agentId ?? "", phase: "finishing" };
  useSharingStore.setState((store) => ({
    asked: { ...store.asked, [move.agentId]: { move, job } },
  }));
  try {
    await run();
    await untilListed(move.agentId, toServerId);
  } finally {
    useSharingStore.setState((store) => {
      const { [move.agentId]: _done, ...asked } = store.asked;
      return { asked };
    });
  }
}

/** Moving is asked of the PC that has the job. It keeps the job if anything goes wrong. */
export function useMoveJob() {
  const { t } = useTranslation();
  const toast = useToast();
  const move = useCallback(
    async (job: BoardJob, to: { serverId: string; name: string }): Promise<boolean> => {
      const { state } = useSharingStore.getState();
      const client = getHostRuntimeStore().getClient(job.serverId);
      const { agentId } = job;
      if (!state || !client || !agentId) {
        toast.error(t("sharing.move.outOfReach"));
        return false;
      }
      const leaves = job.serverId === state.self.serverId;
      const from = state.peers.find((peer) => peer.serverId === job.serverId);
      try {
        await whileAsked(
          job,
          to.serverId,
          {
            peerName: leaves ? to.name : (from?.name ?? ""),
            direction: leaves ? "to" : "from",
            fromCopy: false,
          },
          () => client.moveJob(agentId, to.serverId),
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
    async (job: BoardJob, to: { serverId: string; name: string }) => {
      if (await move(job, to)) toast.show(t("sharing.move.done", { name: to.name }));
    },
    [move, t, toast],
  );
  const carryOn = useCallback(
    async (job: BoardJob) => {
      const { agentId } = job;
      const { state } = useSharingStore.getState();
      const client = state ? getHostRuntimeStore().getClient(state.self.serverId) : null;
      if (!state || !client || !agentId) return;
      try {
        await whileAsked(
          job,
          state.self.serverId,
          {
            peerName: state.peers.find((peer) => peer.serverId === job.serverId)?.name ?? "",
            direction: "from",
            fromCopy: true,
          },
          () => client.carryOnJob(agentId),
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
