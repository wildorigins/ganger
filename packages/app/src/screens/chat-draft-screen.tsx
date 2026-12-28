import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Text, View } from "react-native";
import { useTranslation } from "react-i18next";
import { StyleSheet, withUnistyles } from "react-native-unistyles";
import { ChevronDown } from "lucide-react-native";
import { CHAT_LABEL } from "@ganger/protocol/agent-labels";
import { leaveJob } from "@/board/job-header";
import { CompactHeader } from "@/components/headers/compact-header";
import { Combobox, type ComboboxOption } from "@/components/ui/combobox";
import { PressHighlight } from "@/components/ui/press-highlight";
import { DraftAgentLabelsContext } from "@/composer/draft/workspace-tab";
import { useIsCompactFormFactor } from "@/constants/layout";
import {
  buildDraftWorkspaceAttachmentScopeKey,
  useWorkspaceAttachmentsStore,
} from "@/attachments/workspace-attachments-store";
import { attachChatHistory } from "@/hooks/use-fork-agent";
import { useHostRuntimeClient } from "@/runtime/host-runtime";
import { useToast } from "@/contexts/toast-context";
import { useFormPreferences } from "@/hooks/use-form-preferences";
import { useProvidersSnapshot } from "@/hooks/use-providers-snapshot";
import { useJobRoles } from "@/board/use-job-roles";
import { useOpenAddProject } from "@/hooks/use-open-add-project";
import { ensurePanelsRegistered } from "@/panels/register-panels";
import { PillButton } from "@/pages/page-kit";
import {
  JobPanel,
  JobPaneProviders,
  JobScreenPlaceProvider,
  type JobScreenPlace,
} from "@/screens/job-screen";
import { WEIGHT_MEDIUM } from "@/shell/frame-type";
import { agentTab, retargetTab, type ShellTab } from "@/shell/tabs/model";
import { buildTabRoute } from "@/shell/tabs/routes";
import { useShellTabsStore } from "@/shell/tabs/store";
import { useChatProjects, useProjectFolderWorkspace } from "@/shell/tabs/use-chat-projects";
import { useWorkspace } from "@/stores/session-store-hooks";
import { navigateToWorkspace } from "@/stores/navigation-active-workspace-store";
import type { Theme } from "@/styles/theme";
import { toErrorMessage } from "@/utils/error-messages";
import type { WorkspaceTabTarget } from "@/workspace-tabs/model";

const CHAT_LABELS = { [CHAT_LABEL]: "1" };
const ThemedChevron = withUnistyles(ChevronDown, (theme: Theme) => ({
  color: theme.colors.foregroundMuted,
}));

/** Swaps the draft's tab for the chat it became, and the address with it when it is in front. */
function becomeChat(tab: ShellTab, agentId: string) {
  const store = useShellTabsStore.getState();
  store.update((layout) => retargetTab(layout, tab.id, { kind: "agent", agentId }));
  const chat = agentTab(tab.serverId, agentId);
  if (store.showing && useShellTabsStore.getState().layout.activeId === chat.id) {
    router.replace(buildTabRoute(chat));
  }
}

/** Points the draft at a project's own folder. */
function usePickProject(tab: ShellTab) {
  const toast = useToast();
  const folderWorkspace = useProjectFolderWorkspace(tab.serverId);
  const projects = useChatProjects(tab.serverId);
  const { target } = tab;
  const pick = useCallback(
    (projectId: string) => {
      const project = projects.find((entry) => entry.projectId === projectId);
      if (!project || target.kind !== "draft") return;
      void folderWorkspace(project)
        .then((workspaceId) =>
          useShellTabsStore
            .getState()
            .update((layout) => retargetTab(layout, tab.id, { ...target, workspaceId })),
        )
        .catch((error: unknown) => toast.error(toErrorMessage(error)));
    },
    [folderWorkspace, projects, tab.id, target, toast],
  );
  return { projects, pick };
}

function ProjectPicker({
  options,
  projectId,
  onPick,
}: {
  options: ComboboxOption[];
  projectId: string | null;
  onPick: (projectId: string) => void;
}) {
  const { t } = useTranslation();
  const anchor = useRef<View>(null);
  const [open, setOpen] = useState(false);
  const toggle = useCallback(() => setOpen((value) => !value), []);
  const select = useCallback(
    (id: string) => {
      setOpen(false);
      onPick(id);
    },
    [onPick],
  );
  const name = options.find((option) => option.id === projectId)?.label;
  return (
    <View ref={anchor} collapsable={false}>
      <PressHighlight
        accessibilityRole="button"
        accessibilityLabel={t("chats.pickProject")}
        onPress={toggle}
        style={styles.picker}
        testID="chat-draft-project"
      >
        <Text numberOfLines={1} style={styles.pickerLabel}>
          {name ?? t("chats.pickProject")}
        </Text>
        <ThemedChevron size={13} />
      </PressHighlight>
      <Combobox
        options={options}
        value={projectId ?? ""}
        onSelect={select}
        searchable={options.length > 6}
        title={t("chats.pickProject")}
        open={open}
        onOpenChange={setOpen}
        desktopPlacement="bottom-start"
        desktopMinWidth={280}
        anchorRef={anchor}
      />
    </View>
  );
}

/**
 * The agent a chat starts with when nothing has been chosen before: the one that works on jobs,
 * or else the first that is ready. Null once the message box has a last choice to go back to.
 */
function useFirstAgent(serverId: string) {
  const { preferences, isLoading } = useFormPreferences();
  const { entries } = useProvidersSnapshot(serverId);
  const worker = useJobRoles(serverId).worker?.provider;
  return useMemo(() => {
    if (isLoading || preferences.provider) return null;
    const ready = (entries ?? []).filter(
      (entry) => entry.status === "ready" && entry.enabled !== false,
    );
    const entry = ready.find((candidate) => candidate.provider === worker) ?? ready[0];
    if (!entry) return null;
    const model = entry.models?.find((candidate) => candidate.isDefault) ?? entry.models?.[0];
    return {
      provider: entry.provider,
      modeId: entry.defaultModeId ?? null,
      model: model?.id ?? null,
      thinkingOptionId: model?.defaultThinkingOptionId ?? null,
    };
  }, [entries, isLoading, preferences.provider, worker]);
}

function DraftBody({ tab, workspaceId }: { tab: ShellTab; workspaceId: string }) {
  const workspace = useWorkspace(tab.serverId, workspaceId);
  const folder = workspace?.workspaceDirectory ?? null;
  const draft = tab.target.kind === "draft" ? tab.target : null;
  const draftId = draft?.draftId ?? "";
  const firstAgent = useFirstAgent(tab.serverId);
  const setup = draft?.setup ?? firstAgent;
  const target = useMemo<WorkspaceTabTarget>(
    () => ({
      kind: "draft",
      draftId,
      ...(setup && folder ? { setup: { ...setup, cwd: folder, providerOptions: {} } } : {}),
    }),
    [draftId, folder, setup],
  );
  const openTab = useCallback(
    (next: WorkspaceTabTarget) =>
      navigateToWorkspace({ serverId: tab.serverId, workspaceId, target: next }),
    [tab.serverId, workspaceId],
  );
  const retarget = useCallback(
    (next: WorkspaceTabTarget) => {
      if (next.kind === "agent") becomeChat(tab, next.agentId);
    },
    [tab],
  );
  return (
    <DraftAgentLabelsContext value={CHAT_LABELS}>
      <JobPaneProviders serverId={tab.serverId} workspaceId={workspaceId} onOpenTab={openTab}>
        <JobPanel
          key={workspaceId}
          serverId={tab.serverId}
          workspaceId={workspaceId}
          target={target}
          tabId={tab.id}
          onOpenTab={openTab}
          onRetarget={retarget}
        />
      </JobPaneProviders>
    </DraftAgentLabelsContext>
  );
}

/** Brings back the history a draft carries, which is kept in memory only and is large. */
function useCarriedHistory(tab: ShellTab) {
  const { t } = useTranslation();
  const toast = useToast();
  const client = useHostRuntimeClient(tab.serverId);
  const draftId = tab.target.kind === "draft" ? tab.target.draftId : null;
  const agentId = tab.target.kind === "draft" ? tab.target.historyOf : undefined;
  const asked = useRef(false);
  useEffect(() => {
    if (!client || !draftId || !agentId || asked.current) return;
    asked.current = true;
    const scopeKey = buildDraftWorkspaceAttachmentScopeKey(draftId);
    if (useWorkspaceAttachmentsStore.getState().attachmentsByScope[scopeKey]) return;
    void attachChatHistory({
      client,
      serverId: tab.serverId,
      agentId,
      draftId,
      missingAttachmentMessage: t("message.actions.forkFailed"),
    }).catch((error: unknown) => toast.error(toErrorMessage(error)));
  }, [agentId, client, draftId, t, tab.serverId, toast]);
}

function DraftContent({ tab }: { tab: ShellTab }) {
  const { t } = useTranslation();
  const isCompact = useIsCompactFormFactor();
  useCarriedHistory(tab);
  const { projects, pick } = usePickProject(tab);
  const openAddProject = useOpenAddProject();
  const addProject = useCallback(() => openAddProject(), [openAddProject]);
  const workspaceId = tab.target.kind === "draft" ? tab.target.workspaceId : null;
  const workspace = useWorkspace(tab.serverId, workspaceId);
  const options = useMemo<ComboboxOption[]>(
    () =>
      projects.map((project) => ({
        id: project.projectId,
        label: project.name,
        description: project.folder,
      })),
    [projects],
  );
  const only = !workspaceId && projects.length === 1 ? projects[0].projectId : null;
  useEffect(() => {
    if (only) pick(only);
  }, [only, pick]);
  const picker = (
    <ProjectPicker options={options} projectId={workspace?.projectId ?? null} onPick={pick} />
  );
  return (
    <View style={styles.screen} testID="chat-draft">
      {isCompact ? (
        <CompactHeader navigation="back" onBack={leaveJob} title={t("tabs.newChat")} />
      ) : null}
      <View style={styles.header}>
        {isCompact ? null : (
          <Text style={styles.title} accessibilityRole="header">
            {t("tabs.newChat")}
          </Text>
        )}
        {projects.length > 0 ? picker : null}
      </View>
      {workspaceId && workspace ? (
        <DraftBody tab={tab} workspaceId={workspaceId} />
      ) : (
        <View style={styles.empty}>
          <Text style={styles.emptyText}>
            {t(projects.length > 0 ? "chats.pickProjectHint" : "chats.noProjects")}
          </Text>
          {projects.length > 0 ? null : (
            <PillButton label={t("shell.rail.addProject")} onPress={addProject} />
          )}
        </View>
      )}
    </View>
  );
}

const WHOLE_SCREEN: JobScreenPlace = { shown: true, focused: true };

/** A chat before its first message: pick a project, then write. */
export function ChatDraftScreen({
  draftId,
  place = WHOLE_SCREEN,
}: {
  draftId: string;
  place?: JobScreenPlace;
}) {
  ensurePanelsRegistered();
  const tab = useShellTabsStore((state) =>
    state.layout.tabs.find(
      (entry) => entry.target.kind === "draft" && entry.target.draftId === draftId,
    ),
  );
  if (!tab) return null;
  return (
    <JobScreenPlaceProvider value={place}>
      <DraftContent tab={tab} />
    </JobScreenPlaceProvider>
  );
}

const styles = StyleSheet.create((theme) => ({
  screen: {
    flex: 1,
    minWidth: 0,
    backgroundColor: theme.colors.surface0,
  },
  header: {
    height: 56,
    flexShrink: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 24,
    borderBottomWidth: 1,
    borderBottomColor: theme.colors.border,
  },
  title: {
    fontSize: 16 * theme.textScale,
    fontWeight: theme.fontWeight.semibold,
    color: theme.colors.foreground,
  },
  picker: {
    height: 30,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: 15,
    borderWidth: 1,
    borderColor: theme.colors.border,
  },
  pickerLabel: {
    maxWidth: 260,
    fontSize: 12.5 * theme.textScale,
    fontWeight: WEIGHT_MEDIUM,
    color: theme.colors.foreground,
  },
  empty: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    gap: 14,
    padding: 24,
  },
  emptyText: {
    fontSize: theme.fontSize.base,
    textAlign: "center",
    color: theme.colors.foregroundMuted,
  },
}));
