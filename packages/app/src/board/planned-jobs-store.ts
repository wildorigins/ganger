import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { z } from "zod";
import { createValidatedPersistStorage } from "@/storage/validated-persist-storage";
import type { PlannedJob } from "@/board/board-model";

/** A job the planner made that waits for earlier parts, with what it needs to start later. */
export interface WaitingJob extends PlannedJob {
  projectId: string;
  repoRoot: string;
  provider: string;
  prompt: string;
  ownWorkspace: boolean;
  /** Starts as soon as its parts are done, even when every slot is busy. */
  ignoreSlots: boolean;
  /** The agent that reviews the job before it reaches Review. */
  reviewer?: string;
}

const WaitingJobSchema = z.object({
  id: z.string(),
  planId: z.string(),
  planTitle: z.string(),
  serverId: z.string(),
  projectKey: z.string(),
  projectName: z.string(),
  title: z.string(),
  part: z.number().int(),
  parts: z.number().int(),
  after: z.array(z.number().int()),
  createdAt: z.string(),
  projectId: z.string(),
  repoRoot: z.string(),
  provider: z.string(),
  prompt: z.string(),
  ownWorkspace: z.boolean(),
  ignoreSlots: z.boolean(),
  reviewer: z.string().optional(),
});

const PersistedSchema = z.object({ jobs: z.array(WaitingJobSchema) });

interface PlannedJobsState {
  jobs: WaitingJob[];
  addJobs: (jobs: WaitingJob[]) => void;
  removeJob: (id: string) => void;
}

// The daemon has no queue, so jobs that wait on other parts are held on this device until they
// can start. They start while Ganger is open here.
export const usePlannedJobsStore = create<PlannedJobsState>()(
  persist(
    (set) => ({
      jobs: [],
      addJobs: (jobs) => set((state) => ({ jobs: [...state.jobs, ...jobs] })),
      removeJob: (id) => set((state) => ({ jobs: state.jobs.filter((job) => job.id !== id) })),
    }),
    {
      name: "ganger:planned-jobs",
      storage: createValidatedPersistStorage(AsyncStorage, PersistedSchema),
      partialize: (state) => ({ jobs: state.jobs }),
    },
  ),
);
