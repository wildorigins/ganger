import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import type { DeviceAccessMode, DeviceAccessStatePayload } from "@ganger/protocol/messages";
import { useFetchQuery } from "@/data/query";
import { daemonPairingOfferQueryKey } from "@/data/daemon-pairing";
import { useHostFeature } from "@/runtime/host-features";
import { useHostRuntimeClient, useHostRuntimeIsConnected } from "@/runtime/host-runtime";

export function deviceAccessQueryKey(serverId: string) {
  return ["daemon-device-access", serverId] as const;
}

export interface DeviceAccessControls {
  supported: boolean;
  access: DeviceAccessStatePayload | null;
  isLoading: boolean;
  loadError: string | null;
  /** The mode being switched to, while the daemon moves. */
  pendingMode: DeviceAccessMode | null;
  changeError: string | null;
  setAccess: (mode: DeviceAccessMode, vpnAddress?: string | null) => Promise<boolean>;
}

export function useDeviceAccess(serverId: string): DeviceAccessControls {
  const queryClient = useQueryClient();
  const client = useHostRuntimeClient(serverId);
  const isConnected = useHostRuntimeIsConnected(serverId);
  const supported = useHostFeature(serverId, "deviceAccess");
  const [pendingMode, setPendingMode] = useState<DeviceAccessMode | null>(null);
  const [changeError, setChangeError] = useState<string | null>(null);
  const queryKey = deviceAccessQueryKey(serverId);

  const query = useFetchQuery({
    queryKey,
    queryFn: async () => {
      if (!client) throw new Error("This host is not connected.");
      return client.getDeviceAccess();
    },
    enabled: supported && Boolean(client && isConnected),
    dataShape: "value",
    staleTimeMs: 10_000,
    retry: 1,
  });

  const setAccess = useCallback(
    async (mode: DeviceAccessMode, vpnAddress?: string | null) => {
      if (!client) return false;
      setPendingMode(mode);
      setChangeError(null);
      try {
        const result = await client.setDeviceAccess({ mode, vpnAddress });
        queryClient.setQueryData(deviceAccessQueryKey(serverId), result.access);
        void queryClient.invalidateQueries({ queryKey: daemonPairingOfferQueryKey(serverId) });
        setChangeError(result.error);
        return result.error === null;
      } catch (error) {
        setChangeError(error instanceof Error ? error.message : String(error));
        return false;
      } finally {
        setPendingMode(null);
      }
    },
    [client, queryClient, serverId],
  );

  return {
    supported,
    access: query.data ?? null,
    isLoading: query.isPending && supported,
    loadError: query.error ? query.error.message : null,
    pendingMode,
    changeError,
    setAccess,
  };
}
