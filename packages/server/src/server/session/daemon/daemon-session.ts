import type { TerminalHandover } from "../../agent/terminal-handover.js";
import type pino from "pino";
import type { ProviderAvailability } from "../../agent/agent-manager.js";
import type { SessionInboundMessage, SessionOutboundMessage } from "../../messages.js";
import { getPidLockInfo } from "../../pid-lock.js";
import { readUnconfirmedTerminalCleanup } from "../../../terminal/terminal-worker-reaper.js";
import { generateLocalPairingOffer } from "../../pairing-offer.js";
import type { DeviceAccessController, DeviceAccessState } from "../../device-access-controller.js";
import type { LinkedDevices } from "../../linked-devices/index.js";
import type { AgentNetworkController } from "../../egress/controller.js";
import type { JobRoles } from "@ganger/protocol/messages";
import type { JobState } from "@ganger/protocol/jobs";
import { startLocalModelRuntime } from "../../api-connections.js";
import type { ClaudeMcpState } from "@ganger/protocol/claude-mcp";
import type { ClaudeMcpService } from "../../claude-mcp/service.js";
import type { SettingsPagesStore } from "../../settings-pages/settings-store.js";
import type { Sharing } from "../../share/sharing.js";
import type { QueueRuntime } from "../../jobs/queue-runtime.js";
import type { StorageService } from "../../settings-pages/storage.js";
import type { JobsService as JobHistoryService } from "../../jobs/jobs-service.js";
import {
  collectDaemonDiagnostics,
  type DaemonWebSocketRuntimeDiagnosticSnapshot,
} from "./diagnostics.js";
import { DaemonSelfUpdateSessionController } from "./daemon-self-update-session-controller.js";
import type { ManagedAgent } from "../../agent/agent-manager.js";
import type { PersistedProjectRecord, PersistedWorkspaceRecord } from "../../workspace-registry.js";
import type { DaemonConfigReloadResult } from "../../daemon-config-store.js";
import { isHostAllowed } from "../../egress/allow-list.js";
import { checkPullRequestReadiness, readOriginUrl } from "../../review/pull-request-readiness.js";
import { findExecutable } from "../../../executable-resolution/executable-resolution.js";
import { probeHostViaCliAuthStatus } from "../../../services/forge-cli-command.js";
import { expandTilde } from "../../../utils/path.js";

export interface DaemonRuntimeConfig {
  /** Changes when the user moves the daemon to another address while it runs. */
  listen: string | null;
  worktreesRoot?: string;
  desktopManaged?: boolean;
  deviceAccess?: DeviceAccessController;
  agentNetwork?: AgentNetworkController;
  linkedDevices?: LinkedDevices;
  jobRoles?: JobRolesStore;
  jobs?: JobsService;
  terminalHandover?: Pick<TerminalHandover, "open" | "close">;
  settingsPages?: SettingsPagesStore;
  claudeMcp?: ClaudeMcpService;
  storage?: StorageService;
  /** Job history, templates and the checks that run before Review. */
  jobHistory?: JobHistoryService;
  /** Jobs shared with the user's other PC. */
  sharing?: Sharing;
  /** Planned jobs waiting to start, and the pause on new ones. */
  jobQueue?: QueueRuntime;
}

/** What the job view reads and changes about one job. */
export interface JobsService {
  getState(agentId: string): Promise<JobState>;
  restoreCheckpoint(agentId: string, checkpointId: string): Promise<JobState>;
  /** The user is about to put the agent in this mode. Throws when the job rules it out. */
  pickMode?(agentId: string, modeId: string): void;
}

/** The default provider and model for planning, working on and reviewing jobs. */
export interface JobRolesStore {
  get(): JobRoles;
  set(patch: JobRoles): Promise<JobRoles>;
}

export interface DaemonSessionHost {
  emit(msg: SessionOutboundMessage): void;
  emitLifecycleIntent(intent: {
    type: "restart";
    clientId: string;
    requestId: string;
    reason: string;
    keepTerminals: boolean;
  }): void;
}

export interface DaemonSessionOptions {
  host: DaemonSessionHost;
  clientId: string;
  gangerHome: string;
  serverId: string | undefined;
  daemonVersion: string | undefined;
  daemonRuntimeConfig: DaemonRuntimeConfig | undefined;
  listAgents: () => ManagedAgent[];
  listProjects: () => Promise<PersistedProjectRecord[]>;
  listWorkspaces: () => Promise<PersistedWorkspaceRecord[]>;
  listProviderAvailability: () => Promise<ProviderAvailability[]>;
  /** Why this host's terminals cannot be served (held by a newer Ganger's worker), if so. */
  getTerminalsUnavailable?: () => string | null;
  getWebSocketRuntimeMetrics?: () => DaemonWebSocketRuntimeDiagnosticSnapshot | null;
  getObservationMetrics?: () => Record<string, number>;
  logger: pino.Logger;
  reloadConfig: () => Promise<DaemonConfigReloadResult>;
}

/**
 * A client's read surface for the daemon process itself: its runtime status
 * (pid-lock start time, listen address, provider availability) and
 * a fresh local pairing offer for connecting a new client, and which devices
 * can reach this PC. Owns the `daemon.*` RPCs.
 */
export class DaemonSession {
  private readonly host: DaemonSessionHost;
  private readonly clientId: string;
  private readonly gangerHome: string;
  private readonly serverId: string | undefined;
  private readonly daemonVersion: string | undefined;
  private readonly daemonRuntimeConfig: DaemonRuntimeConfig | undefined;
  private readonly listAgents: () => ManagedAgent[];
  private readonly listProjects: () => Promise<PersistedProjectRecord[]>;
  private readonly listWorkspaces: () => Promise<PersistedWorkspaceRecord[]>;
  private readonly listProviderAvailability: () => Promise<ProviderAvailability[]>;
  private readonly getTerminalsUnavailable: () => string | null;
  private readonly getWebSocketRuntimeMetrics: () => DaemonWebSocketRuntimeDiagnosticSnapshot | null;
  private readonly getObservationMetrics: DaemonSessionOptions["getObservationMetrics"];
  private readonly logger: pino.Logger;
  private readonly selfUpdate: DaemonSelfUpdateSessionController;
  private readonly reloadConfig: () => Promise<DaemonConfigReloadResult>;

  constructor(options: DaemonSessionOptions) {
    this.host = options.host;
    this.clientId = options.clientId;
    this.gangerHome = options.gangerHome;
    this.serverId = options.serverId;
    this.daemonVersion = options.daemonVersion;
    this.daemonRuntimeConfig = options.daemonRuntimeConfig;
    this.listAgents = options.listAgents;
    this.listProjects = options.listProjects;
    this.listWorkspaces = options.listWorkspaces;
    this.listProviderAvailability = options.listProviderAvailability;
    this.getTerminalsUnavailable = options.getTerminalsUnavailable ?? (() => null);
    this.getWebSocketRuntimeMetrics = options.getWebSocketRuntimeMetrics ?? (() => null);
    this.getObservationMetrics = options.getObservationMetrics;
    this.logger = options.logger;
    this.reloadConfig = options.reloadConfig;
    this.selfUpdate = new DaemonSelfUpdateSessionController({
      clientId: this.clientId,
      daemonVersion: this.daemonVersion ?? null,
      desktopManaged: this.daemonRuntimeConfig?.desktopManaged === true,
      emit: (msg) => this.host.emit(msg),
      emitLifecycleIntent: (intent) => this.host.emitLifecycleIntent(intent),
      sessionLogger: this.logger,
    });
  }

  async handleGetStatusRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.get_status.request" }>,
  ): Promise<void> {
    // Read outside the degraded-status fallback below: a status that cannot say whether
    // terminal cleanup finished must fail the request, not report that nothing is left.
    const terminalCleanupUnconfirmed = (await readUnconfirmedTerminalCleanup(this.gangerHome)).map(
      ({ pid, role, reason, detail }) => ({ pid, role, reason, detail }),
    );
    const terminalsUnavailable = this.getTerminalsUnavailable();
    try {
      const pidInfo = await getPidLockInfo(this.gangerHome);
      const providers = (await this.listProviderAvailability()).map((p) => ({
        provider: p.provider,
        available: p.available,
        error: p.error ?? null,
      }));
      this.host.emit({
        type: "daemon.get_status.response",
        payload: {
          requestId: msg.requestId,
          serverId: this.serverId ?? "",
          version: this.daemonVersion ?? null,
          pid: process.pid,
          nodePath: process.execPath,
          startedAt: pidInfo?.startedAt ?? null,
          listen: this.daemonRuntimeConfig?.listen ?? null,
          providers,
          terminalCleanupUnconfirmed,
          ...(terminalsUnavailable ? { terminalsUnavailable } : {}),
        },
      });
    } catch (error) {
      this.logger.error({ err: error }, "Failed to handle daemon status request");
      this.host.emit({
        type: "daemon.get_status.response",
        payload: {
          requestId: msg.requestId,
          serverId: this.serverId ?? "",
          version: this.daemonVersion ?? null,
          pid: process.pid,
          nodePath: process.execPath,
          startedAt: null,
          listen: null,
          providers: [],
          terminalCleanupUnconfirmed,
          ...(terminalsUnavailable ? { terminalsUnavailable } : {}),
        },
      });
    }
  }

  async handleGetPairingOfferRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.get_pairing_offer.request" }>,
  ): Promise<void> {
    try {
      const pairing = await generateLocalPairingOffer({
        gangerHome: this.gangerHome,
        listen: this.daemonRuntimeConfig?.listen ?? null,
        includeQr: true,
        logger: this.logger,
      });
      this.host.emit({
        type: "daemon.get_pairing_offer.response",
        payload: {
          requestId: msg.requestId,
          url: pairing.url ?? "",
          qr: pairing.qr ?? null,
          available: pairing.available,
        },
      });
    } catch (error) {
      this.logger.error({ err: error }, "Failed to handle daemon pairing offer request");
      this.host.emit({
        type: "rpc_error",
        payload: {
          requestId: msg.requestId,
          requestType: "daemon.get_pairing_offer.request",
          error: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }

  async handleGetDeviceAccessRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.network.get_device_access.request" }>,
  ): Promise<void> {
    const deviceAccess = this.daemonRuntimeConfig?.deviceAccess;
    if (!deviceAccess) {
      this.emitUnsupported(msg.requestId, msg.type);
      return;
    }
    this.host.emit({
      type: "daemon.network.get_device_access.response",
      payload: { requestId: msg.requestId, access: deviceAccess.getState() },
    });
  }

  async handleSetDeviceAccessRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.network.set_device_access.request" }>,
  ): Promise<void> {
    const deviceAccess = this.daemonRuntimeConfig?.deviceAccess;
    if (!deviceAccess) {
      this.emitUnsupported(msg.requestId, msg.type);
      return;
    }
    let access: DeviceAccessState;
    let error: string | null = null;
    try {
      access = await deviceAccess.set({ mode: msg.mode, vpnAddress: msg.vpnAddress ?? null });
    } catch (cause) {
      this.logger.warn({ err: cause, mode: msg.mode }, "Failed to change device access");
      error = cause instanceof Error ? cause.message : String(cause);
      access = deviceAccess.getState();
    }
    this.host.emit({
      type: "daemon.network.set_device_access.response",
      payload: { requestId: msg.requestId, access, error },
    });
  }

  async handleGetEgressRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.network.get_egress.request" }>,
  ): Promise<void> {
    const agentNetwork = this.daemonRuntimeConfig?.agentNetwork;
    if (!agentNetwork) {
      this.emitUnsupported(msg.requestId, msg.type);
      return;
    }
    this.host.emit({
      type: "daemon.network.get_egress.response",
      payload: { requestId: msg.requestId, egress: await agentNetwork.getState() },
    });
  }

  async handleSetEgressHostRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.network.set_egress_host.request" }>,
  ): Promise<void> {
    const agentNetwork = this.daemonRuntimeConfig?.agentNetwork;
    if (!agentNetwork) {
      this.emitUnsupported(msg.requestId, msg.type);
      return;
    }
    try {
      const egress = await agentNetwork.setHost(msg.host, msg.enabled);
      this.host.emit({
        type: "daemon.network.set_egress_host.response",
        payload: { requestId: msg.requestId, egress, error: null },
      });
    } catch (error) {
      this.host.emit({
        type: "daemon.network.set_egress_host.response",
        payload: {
          requestId: msg.requestId,
          egress: null,
          error: error instanceof Error ? error.message : String(error),
        },
      });
    }
  }

  async handleGetJobRolesRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.roles.get_job_roles.request" }>,
  ): Promise<void> {
    const jobRoles = this.daemonRuntimeConfig?.jobRoles;
    if (!jobRoles) {
      this.emitUnsupported(msg.requestId, msg.type);
      return;
    }
    this.host.emit({
      type: "daemon.roles.get_job_roles.response",
      payload: { requestId: msg.requestId, roles: jobRoles.get() },
    });
  }

  async handleSetJobRolesRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.roles.set_job_roles.request" }>,
  ): Promise<void> {
    const jobRoles = this.daemonRuntimeConfig?.jobRoles;
    if (!jobRoles) {
      this.emitUnsupported(msg.requestId, msg.type);
      return;
    }
    let error: string | null = null;
    let roles = jobRoles.get();
    try {
      roles = await jobRoles.set(msg.roles);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    }
    this.host.emit({
      type: "daemon.roles.set_job_roles.response",
      payload: { requestId: msg.requestId, roles, error },
    });
  }

  async handlePullRequestReadinessRequest(
    msg: Extract<SessionInboundMessage, { type: "review.pull_request_readiness.request" }>,
  ): Promise<void> {
    const agentNetwork = this.daemonRuntimeConfig?.agentNetwork;
    try {
      const readiness = await checkPullRequestReadiness(expandTilde(msg.cwd), {
        remoteUrl: readOriginUrl,
        isHostAllowed: async (host) => {
          if (!agentNetwork) return null;
          const state = await agentNetwork.getState();
          return isHostAllowed(state.allowed, host);
        },
        findExecutable,
        isSignedIn: (cli, host) =>
          probeHostViaCliAuthStatus({ cli, host, envOverlay: { GH_PROMPT_DISABLED: "1" } }),
      });
      this.host.emit({
        type: "review.pull_request_readiness.response",
        payload: { requestId: msg.requestId, readiness, error: null },
      });
    } catch (cause) {
      this.host.emit({
        type: "review.pull_request_readiness.response",
        payload: {
          requestId: msg.requestId,
          readiness: null,
          error: cause instanceof Error ? cause.message : String(cause),
        },
      });
    }
  }

  async handleGetJobStateRequest(
    msg: Extract<SessionInboundMessage, { type: "job.get_state.request" }>,
  ): Promise<void> {
    const jobs = this.daemonRuntimeConfig?.jobs;
    if (!jobs) {
      this.emitUnsupported(msg.requestId, msg.type);
      return;
    }
    let state: JobState | null = null;
    let error: string | null = null;
    try {
      state = await jobs.getState(msg.agentId);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    }
    this.host.emit({
      type: "job.get_state.response",
      payload: { requestId: msg.requestId, agentId: msg.agentId, state, error },
    });
  }

  async handleRestoreJobCheckpointRequest(
    msg: Extract<SessionInboundMessage, { type: "job.restore_checkpoint.request" }>,
  ): Promise<void> {
    const jobs = this.daemonRuntimeConfig?.jobs;
    if (!jobs) {
      this.emitUnsupported(msg.requestId, msg.type);
      return;
    }
    let state: JobState | null = null;
    let error: string | null = null;
    try {
      state = await jobs.restoreCheckpoint(msg.agentId, msg.checkpointId);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    }
    this.host.emit({
      type: "job.restore_checkpoint.response",
      payload: { requestId: msg.requestId, agentId: msg.agentId, state, error },
    });
  }

  async handleGetClaudeMcpStateRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.claude_mcp.get_state.request" }>,
  ): Promise<void> {
    await this.answerClaudeMcpState(
      msg,
      "daemon.claude_mcp.get_state.response",
      async (service) => {
        if (msg.refresh) await this.daemonRuntimeConfig?.agentNetwork?.reload();
        return service.getState(expandTilde(msg.cwd), msg.refresh);
      },
    );
  }

  async handleSetClaudeMcpServerEnabledRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.claude_mcp.set_server_enabled.request" }>,
  ): Promise<void> {
    await this.answerClaudeMcpState(
      msg,
      "daemon.claude_mcp.set_server_enabled.response",
      (service) => service.setEnabled(expandTilde(msg.cwd), msg.name, msg.enabled),
    );
  }

  async handleStartClaudeMcpSignInRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.claude_mcp.start_sign_in.request" }>,
  ): Promise<void> {
    const service = this.daemonRuntimeConfig?.claudeMcp;
    if (!service) {
      this.emitUnsupported(msg.requestId, msg.type);
      return;
    }
    let url: string | null = null;
    let error: string | null = null;
    try {
      url = await service.startSignIn(expandTilde(msg.cwd), msg.name);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    }
    this.host.emit({
      type: "daemon.claude_mcp.start_sign_in.response",
      payload: { requestId: msg.requestId, url, error },
    });
  }

  private async answerClaudeMcpState(
    msg: Extract<
      SessionInboundMessage,
      {
        type:
          | "daemon.claude_mcp.get_state.request"
          | "daemon.claude_mcp.set_server_enabled.request";
      }
    >,
    type: "daemon.claude_mcp.get_state.response" | "daemon.claude_mcp.set_server_enabled.response",
    answer: (service: ClaudeMcpService) => Promise<ClaudeMcpState>,
  ): Promise<void> {
    const service = this.daemonRuntimeConfig?.claudeMcp;
    if (!service) {
      this.emitUnsupported(msg.requestId, msg.type);
      return;
    }
    let state: ClaudeMcpState | null = null;
    let error: string | null = null;
    try {
      state = await answer(service);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    }
    this.host.emit({ type, payload: { requestId: msg.requestId, state, error } });
  }

  async handleGetSettingsPagesRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.settings_pages.get.request" }>,
  ): Promise<void> {
    const store = this.daemonRuntimeConfig?.settingsPages;
    if (!store) {
      this.emitUnsupported(msg.requestId, msg.type);
      return;
    }
    this.host.emit({
      type: "daemon.settings_pages.get.response",
      payload: { requestId: msg.requestId, settings: store.get() },
    });
  }

  async handleSetSettingsPagesRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.settings_pages.set.request" }>,
  ): Promise<void> {
    const store = this.daemonRuntimeConfig?.settingsPages;
    if (!store) {
      this.emitUnsupported(msg.requestId, msg.type);
      return;
    }
    let error: string | null = null;
    let settings = store.get();
    try {
      settings = await store.set(msg.patch);
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    }
    this.host.emit({
      type: "daemon.settings_pages.set.response",
      payload: { requestId: msg.requestId, settings, error },
    });
  }

  async handleGetStorageUsageRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.storage.get_usage.request" }>,
  ): Promise<void> {
    const storage = this.daemonRuntimeConfig?.storage;
    if (!storage) {
      this.emitUnsupported(msg.requestId, msg.type);
      return;
    }
    this.host.emit({
      type: "daemon.storage.get_usage.response",
      payload: { requestId: msg.requestId, usage: await storage.usage() },
    });
  }

  async handleStorageCleanUpRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.storage.clean_up.request" }>,
  ): Promise<void> {
    const storage = this.daemonRuntimeConfig?.storage;
    if (!storage) {
      this.emitUnsupported(msg.requestId, msg.type);
      return;
    }
    let error: string | null = null;
    let result = { freedBytes: 0, removed: 0 };
    try {
      result = await storage.cleanUp();
    } catch (cause) {
      error = cause instanceof Error ? cause.message : String(cause);
    }
    this.host.emit({
      type: "daemon.storage.clean_up.response",
      payload: { requestId: msg.requestId, usage: await storage.usage(), ...result, error },
    });
  }

  async handleStartLocalRuntimeRequest(
    msg: Extract<SessionInboundMessage, { type: "providers.local.start_runtime.request" }>,
  ): Promise<void> {
    const result = await startLocalModelRuntime(msg.runtimeId);
    this.host.emit({
      type: "providers.local.start_runtime.response",
      payload: { requestId: msg.requestId, ...result },
    });
  }

  private emitUnsupported(requestId: string, requestType: SessionInboundMessage["type"]): void {
    this.host.emit({
      type: "rpc_error",
      payload: {
        requestId,
        requestType,
        error: "Update the host to use this.",
        code: "handler_error",
      },
    });
  }

  async handleConfigReloadRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.config.reload.request" }>,
  ): Promise<void> {
    try {
      this.host.emit({
        type: "daemon.config.reload.response",
        payload: { requestId: msg.requestId, ...(await this.reloadConfig()) },
      });
    } catch (error) {
      this.logger.error({ err: error }, "Failed to reload daemon config");
      this.host.emit({
        type: "rpc_error",
        payload: {
          requestId: msg.requestId,
          requestType: msg.type,
          error: error instanceof Error ? error.message : String(error),
          code: "handler_error",
        },
      });
    }
  }

  async handleDiagnosticsRequest(
    msg: Extract<SessionInboundMessage, { type: "diagnostics.request" }>,
  ): Promise<void> {
    try {
      const diagnostic = await collectDaemonDiagnostics({
        gangerHome: this.gangerHome,
        serverId: this.serverId,
        daemonVersion: this.daemonVersion,
        daemonRuntimeConfig: this.daemonRuntimeConfig,
        listAgents: this.listAgents,
        listProjects: this.listProjects,
        listWorkspaces: this.listWorkspaces,
        listProviderAvailability: this.listProviderAvailability,
        getWebSocketRuntimeMetrics: this.getWebSocketRuntimeMetrics,
        getObservationMetrics: this.getObservationMetrics,
        logger: this.logger,
      });
      this.host.emit({
        type: "diagnostics.response",
        payload: {
          requestId: msg.requestId,
          diagnostic,
        },
      });
    } catch (error) {
      this.logger.error({ err: error }, "Failed to handle diagnostics request");
      this.host.emit({
        type: "diagnostics.response",
        payload: {
          requestId: msg.requestId,
          diagnostic: `Ganger diagnostics\n  Error: ${
            error instanceof Error ? error.message : String(error)
          }`,
        },
      });
    }
  }

  async handleUpdateRequest(
    msg: Extract<SessionInboundMessage, { type: "daemon.update.request" }>,
  ): Promise<void> {
    await this.selfUpdate.dispatch(msg);
  }
}
