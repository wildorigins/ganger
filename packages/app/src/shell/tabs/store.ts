import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { z } from "zod";
import { createValidatedPersistStorage } from "@/storage/validated-persist-storage";
import { NO_TABS, settleTabs, ShellTabsSchema, type ShellTabs } from "@/shell/tabs/model";

const PersistedSchema = z.object({
  layout: ShellTabsSchema,
  /** A tab was on screen when Ganger closed, rather than the board or another page. */
  showing: z.boolean(),
});

interface ShellTabsState extends z.infer<typeof PersistedSchema> {
  hydrated: boolean;
  /** The tab whose name is being typed. */
  renamingId: string | null;
  update: (change: (layout: ShellTabs) => ShellTabs) => void;
  setShowing: (showing: boolean) => void;
  setRenaming: (id: string | null) => void;
}

export const useShellTabsStore = create<ShellTabsState>()(
  persist(
    (set) => ({
      layout: NO_TABS,
      showing: false,
      hydrated: false,
      renamingId: null,
      update: (change) => set((state) => ({ layout: change(state.layout) })),
      setShowing: (showing) => set({ showing }),
      setRenaming: (renamingId) => set({ renamingId }),
    }),
    {
      name: "ganger:shell-tabs",
      storage: createValidatedPersistStorage(AsyncStorage, PersistedSchema),
      partialize: (state) => ({ layout: state.layout, showing: state.showing }),
      merge: (stored, current) => {
        const saved = stored as z.infer<typeof PersistedSchema> | undefined;
        return saved ? { ...current, ...saved, layout: settleTabs(saved.layout) } : current;
      },
      onRehydrateStorage: () => () => useShellTabsStore.setState({ hydrated: true }),
    },
  ),
);
