import type {
  GangerApi,
  GangerAgent,
  GangerAgentHandle,
  GangerWorkspace,
  GangerWorkspaceHandle,
  GangerWorkspaceCreateOptions,
} from "@ganger/client";
import type { GangerTerminal, GangerTerminalHandle } from "@ganger/client";
import type { PluginProjectSnapshot } from "../contracts.js";
import type { AgentRef, ProjectRef, TerminalRef, WorkspaceRef } from "../refs.js";
import type { PluginSidebarViewProps } from "./contracts.js";

export interface PluginProjectHandle {
  readonly ref: ProjectRef;
  open(): void;
  createWorkspace(
    input?: Omit<GangerWorkspaceCreateOptions, "source"> & {
      source?: GangerWorkspaceCreateOptions["source"];
    },
  ): Promise<GangerWorkspaceHandle>;
}
export interface PluginTerminalHandle extends GangerTerminalHandle {
  focus(): void;
}
export interface PluginGangerApi extends GangerApi {
  workspaces: Omit<GangerApi["workspaces"], "ref"> & {
    ref(workspace: string | GangerWorkspace | WorkspaceRef): GangerWorkspaceHandle;
  };
  agents: Omit<GangerApi["agents"], "ref"> & {
    ref(agent: string | GangerAgent | AgentRef): GangerAgentHandle;
  };
  projects: GangerApi["projects"] & { ref(project: ProjectRef): PluginProjectHandle };
  terminals: Omit<GangerApi["terminals"], "ref"> & {
    ref(terminal: TerminalRef): PluginTerminalHandle;
    ref(terminal: string | GangerTerminal): GangerTerminalHandle;
  };
}

/** Host adapter; the installation retains its single API identity across every surface. */
export function createPluginReferenceApi(input: {
  ganger: GangerApi;
  resolveHost(hostId: string): GangerApi;
  readProject(ref: ProjectRef): PluginProjectSnapshot | null;
  navigation: PluginSidebarViewProps["navigation"];
}): PluginGangerApi {
  const { ganger } = input;
  const workspaceRef = ganger.workspaces.ref;
  const agentRef = ganger.agents.ref;
  const terminalRef = ganger.terminals.ref;
  function refWorkspace(workspace: string | GangerWorkspace | WorkspaceRef) {
    if (typeof workspace !== "string" && "hostId" in workspace)
      return input.resolveHost(workspace.hostId).workspaces.ref(workspace.id);
    return workspaceRef(workspace);
  }
  function refAgent(agent: string | GangerAgent | AgentRef) {
    if (typeof agent !== "string" && "hostId" in agent)
      return input.resolveHost(agent.hostId).agents.ref(agent.id);
    return agentRef(agent);
  }
  function terminal(ref: TerminalRef): PluginTerminalHandle;
  function terminal(ref: string | GangerTerminal): GangerTerminalHandle;
  function terminal(ref: TerminalRef | string | GangerTerminal): GangerTerminalHandle {
    if (typeof ref !== "string" && "hostId" in ref) {
      const handle = input.resolveHost(ref.hostId).terminals.ref(ref.id);
      return Object.assign(handle, { focus: () => input.navigation.openTerminal(ref) });
    }
    return terminalRef(ref);
  }
  function project(ref: ProjectRef): PluginProjectHandle {
    return {
      ref,
      open: () => input.navigation.openProject(ref),
      async createWorkspace(options = {}) {
        const snapshot = input.readProject(ref);
        if (!snapshot) throw new Error("Project is no longer available");
        const source = options.source ?? { kind: "directory", path: snapshot.rootPath };
        return input.resolveHost(ref.hostId).workspaces.create({ ...options, source });
      },
    };
  }
  return Object.assign(ganger, {
    workspaces: Object.assign(ganger.workspaces, { ref: refWorkspace }),
    agents: Object.assign(ganger.agents, { ref: refAgent }),
    projects: Object.assign(ganger.projects, { ref: project }),
    terminals: Object.assign(ganger.terminals, { ref: terminal }),
  });
}
