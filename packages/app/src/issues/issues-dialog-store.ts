import { create } from "zustand";

interface IssuesDialogState {
  /** The project to start with, or "" for the first one with GitHub; null while closed. */
  projectName: string | null;
  open: (projectName?: string | null) => void;
  close: () => void;
}

/** Lets the Board's button and the command palette open the same dialog. */
export const useIssuesDialogStore = create<IssuesDialogState>()((set) => ({
  projectName: null,
  open: (projectName) => set({ projectName: projectName ?? "" }),
  close: () => set({ projectName: null }),
}));
