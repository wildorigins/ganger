import AsyncStorage from "@react-native-async-storage/async-storage";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { z } from "zod";
import { createValidatedPersistStorage } from "@/storage/validated-persist-storage";
import { type WaitingJob, WaitingJobSchema } from "@ganger/protocol/planned-jobs";

const PersistedSchema = z.object({ jobs: z.array(WaitingJobSchema) });

interface PlannedJobsState {
  jobs: WaitingJob[];
  addJobs: (jobs: WaitingJob[]) => void;
  removeJob: (id: string) => void;
}

// COMPAT(jobQueue): added in v0.16.0, remove after 2027-12-31. A host keeps its own waiting jobs and
// takes the ones held here as soon as it is in reach (board/job-queue.ts). For an older host they
// stay on this device and start while Ganger is open here.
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
