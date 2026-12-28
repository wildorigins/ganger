import { useCallback, useMemo } from "react";
import { useTranslation } from "react-i18next";
import { CHAT_LABEL } from "@ganger/protocol/agent-labels";
import { useShellHostId } from "@/connections/shell-page";
import { useToast } from "@/contexts/toast-context";
import { prepareForkDraft } from "@/hooks/use-fork-agent";
import {
  agentTab,
  draftTab,
  endSplit,
  splitWith,
  tabsBeside,
  togglePinned,
  type ShellTab,
} from "@/shell/tabs/model";
import { closeShellTabs, openShellTab, showTab } from "@/shell/tabs/routes";
import { useShellTabsStore } from "@/shell/tabs/store";
import { generateDraftId } from "@/stores/draft-keys";
import { useSessionStore } from "@/stores/session-store";
import { toErrorMessage } from "@/utils/error-messages";

function findAgent(serverId: string, agentId: string) {
  return useSessionStore.getState().sessions[serverId]?.agents.get(agentId) ?? null;
}

/** Puts a tab beside the one in front. */
export function openBeside(id: string): void {
  useShellTabsStore.getState().update((layout) => splitWith(layout, id));
  showTab(id);
}

export function toggleSplit(): void {
  const { layout, update } = useShellTabsStore.getState();
  if (layout.split) update(endSplit);
  else if (layout.activeId) openBeside(layout.activeId);
}

/** The project folder of the chat in front, which is where a new one most likely belongs. */
function workspaceInFront(serverId: string): string | null {
  const { layout } = useShellTabsStore.getState();
  const tab = layout.tabs.find((entry) => entry.id === layout.activeId);
  if (!tab || tab.serverId !== serverId) return null;
  if (tab.target.kind === "draft") return tab.target.workspaceId;
  return findAgent(serverId, tab.target.agentId)?.workspaceId ?? null;
}

/** Opens an empty chat. It becomes a real one with its first message. */
export function useNewChat(): () => void {
  const serverId = useShellHostId();
  return useCallback(() => {
    if (!serverId) return;
    openShellTab(draftTab(serverId, generateDraftId(), workspaceInFront(serverId)));
  }, [serverId]);
}

export function useShellTabActions() {
  const { t } = useTranslation();
  const toast = useToast();
  return useMemo(() => {
    const attempt = (work: () => Promise<void>) =>
      void work().catch((error: unknown) => toast.error(toErrorMessage(error)));

    /** A new chat with this one's history, where the agent itself cannot copy a session. */
    const continueInDraft = async (tab: ShellTab, agentId: string, keepsProject: boolean) => {
      const client = useSessionStore.getState().sessions[tab.serverId]?.client;
      const agent = findAgent(tab.serverId, agentId);
      if (!client || !agent) throw new Error(t("workspace.terminal.hostDisconnected"));
      const draftId = await prepareForkDraft({
        client,
        serverId: tab.serverId,
        agentId,
        missingAttachmentMessage: t("message.actions.forkFailed"),
      });
      openShellTab(
        draftTab(tab.serverId, draftId, keepsProject ? (agent.workspaceId ?? null) : null, {
          historyOf: agentId,
          setup: {
            provider: agent.provider,
            modeId: agent.currentModeId ?? null,
            model: agent.model ?? null,
            thinkingOptionId: agent.thinkingOptionId ?? null,
          },
        }),
      );
    };

    return {
      rename: (id: string) => useShellTabsStore.getState().setRenaming(id),
      saveName: (tab: ShellTab, name: string) => {
        useShellTabsStore.getState().setRenaming(null);
        const { target } = tab;
        if (target.kind !== "agent") return;
        if (name.trim() === (findAgent(tab.serverId, target.agentId)?.title?.trim() ?? "")) return;
        attempt(async () => {
          const client = useSessionStore.getState().sessions[tab.serverId]?.client;
          if (!client) throw new Error(t("workspace.terminal.hostDisconnected"));
          await client.updateAgent(target.agentId, { name: name.trim() });
        });
      },
      togglePin: (id: string) =>
        useShellTabsStore.getState().update((layout) => togglePinned(layout, id)),
      duplicate: (tab: ShellTab) => {
        const { target } = tab;
        if (target.kind !== "agent") return;
        attempt(async () => {
          const client = useSessionStore.getState().sessions[tab.serverId]?.client;
          const agent = findAgent(tab.serverId, target.agentId);
          if (!client || !agent) throw new Error(t("workspace.terminal.hostDisconnected"));
          if (!agent.capabilities.supportsDuplicate) {
            await continueInDraft(tab, target.agentId, true);
            return;
          }
          const copyId = await client.duplicateAgent(target.agentId, {
            name: t("tabs.copyName", { name: agent.title?.trim() || t("tabs.untitled") }),
            labels: { [CHAT_LABEL]: "1" },
          });
          openShellTab(agentTab(tab.serverId, copyId));
        });
      },
      moveToProject: (tab: ShellTab) => {
        const { target } = tab;
        if (target.kind === "agent") {
          attempt(() => continueInDraft(tab, target.agentId, false));
        }
      },
      makeJob: (tab: ShellTab) => {
        const { target } = tab;
        if (target.kind !== "agent") return;
        attempt(async () => {
          const client = useSessionStore.getState().sessions[tab.serverId]?.client;
          if (!client) throw new Error(t("workspace.terminal.hostDisconnected"));
          await client.updateAgent(target.agentId, { labels: { [CHAT_LABEL]: "0" } });
          toast.show(t("chats.madeJob"));
        });
      },
      openInTerminal: (tab: ShellTab) => {
        const { target } = tab;
        if (target.kind !== "agent") return;
        attempt(async () => {
          const client = useSessionStore.getState().sessions[tab.serverId]?.client;
          if (!client) throw new Error(t("workspace.terminal.hostDisconnected"));
          await client.openAgentInTerminal(target.agentId);
          showTab(tab.id);
        });
      },
      closeOthers: (id: string) =>
        closeShellTabs(tabsBeside(useShellTabsStore.getState().layout, id, "others")),
      closeRight: (id: string) =>
        closeShellTabs(tabsBeside(useShellTabsStore.getState().layout, id, "right")),
    };
  }, [t, toast]);
}
