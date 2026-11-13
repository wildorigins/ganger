import net from "node:net";

import { buildOfferEndpoints } from "./connection-offer.js";
import type { DaemonListener } from "./daemon-listener.js";
import {
  deviceAccessOf,
  findVpnAddresses,
  listenForDeviceAccess,
  type DeviceAccessMode,
  type DeviceAccessSetting,
  type VpnAddressCandidate,
} from "./device-access.js";
import { parseListenString, type ListenTarget } from "./listen-target.js";

export interface DeviceAccessState extends DeviceAccessSetting {
  /** What `daemon.listen` is now, such as `0.0.0.0:6767`. */
  listen: string | null;
  /** The addresses a pairing link offers, empty while only this PC can connect. */
  endpoints: string[];
  vpnCandidates: VpnAddressCandidate[];
  /** Why the daemon cannot change who can reach it, or null when it can. */
  locked: string | null;
}

interface LoggerLike {
  info(obj: object, msg?: string): void;
}

export interface DeviceAccessControllerOptions {
  listener: DaemonListener;
  /** Writes `daemon.listen` to config.json so the next start uses it too. */
  persistListen: (listen: string) => Promise<void>;
  /** Set when a launch flag or environment variable fixes the listen address. */
  listenOverridden: boolean;
  onListenChanged?: (listen: string) => void;
  findVpnAddresses?: () => VpnAddressCandidate[];
  logger?: LoggerLike;
}

export const LISTEN_OVERRIDDEN_MESSAGE =
  "This daemon was started with a fixed address (--listen or GANGER_LISTEN). Change it there.";
const NOT_TCP_MESSAGE =
  "This daemon listens on a socket file, so other devices cannot reach it. Change daemon.listen to a port first.";

/**
 * Changes which devices can reach the daemon while it runs: moves the
 * listening address, then saves it as `daemon.listen`.
 */
export class DeviceAccessController {
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly options: DeviceAccessControllerOptions) {}

  getState(): DeviceAccessState {
    const target = this.options.listener.target;
    const setting = target
      ? deviceAccessOf(target)
      : { mode: "this_pc" as const, vpnAddress: null };
    return {
      ...setting,
      listen: target ? formatListen(target) : null,
      endpoints:
        target?.type === "tcp"
          ? buildOfferEndpoints({ listenHost: target.host, port: target.port })
          : [],
      vpnCandidates: (this.options.findVpnAddresses ?? findVpnAddresses)(),
      locked: this.lockedReason(target),
    };
  }

  set(input: { mode: DeviceAccessMode; vpnAddress?: string | null }): Promise<DeviceAccessState> {
    const run = this.queue.then(() => this.apply(input));
    this.queue = run.catch(() => undefined);
    return run;
  }

  private async apply(input: {
    mode: DeviceAccessMode;
    vpnAddress?: string | null;
  }): Promise<DeviceAccessState> {
    const current = this.options.listener.target;
    const locked = this.lockedReason(current);
    if (locked || !current || current.type !== "tcp") throw new Error(locked ?? NOT_TCP_MESSAGE);

    const listen = listenForDeviceAccess(
      { mode: input.mode, vpnAddress: input.vpnAddress ?? null },
      current.port,
    );
    const next = parseListenString(listen);
    if (formatListen(next) === formatListen(current)) return this.getState();

    try {
      await this.options.listener.rebind(next);
    } catch (error) {
      throw new Error(describeBindError(error, next), { cause: error });
    }
    try {
      await this.options.persistListen(listen);
    } catch (error) {
      await this.options.listener.rebind(current);
      throw error;
    }
    this.options.onListenChanged?.(listen);
    this.options.logger?.info({ listen, mode: input.mode }, "Daemon address changed");
    return this.getState();
  }

  private lockedReason(target: ListenTarget | null): string | null {
    if (this.options.listenOverridden) return LISTEN_OVERRIDDEN_MESSAGE;
    if (target && target.type !== "tcp") return NOT_TCP_MESSAGE;
    return null;
  }
}

export function formatListen(target: ListenTarget): string {
  if (target.type !== "tcp") return target.path;
  const host = net.isIPv6(target.host) ? `[${target.host}]` : target.host;
  return `${host}:${target.port}`;
}

function describeBindError(error: unknown, target: ListenTarget): string {
  const code = (error as NodeJS.ErrnoException | undefined)?.code;
  const where = formatListen(target);
  if (code === "EADDRNOTAVAIL") {
    return `This PC has no address ${where.replace(/:\d+$/, "")}. Check the VPN is connected.`;
  }
  if (code === "EADDRINUSE") return `Another program is using ${where}.`;
  if (code === "EACCES") return `Ganger is not allowed to listen on ${where}.`;
  return error instanceof Error ? error.message : String(error);
}
