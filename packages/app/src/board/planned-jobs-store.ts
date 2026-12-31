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
