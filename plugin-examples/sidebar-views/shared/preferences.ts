import { defineSettings } from "@ganger/plugin";
import { z } from "zod";
export const folders = defineSettings({
  id: "folders",
  scope: "device",
  version: 1,
  schema: z.object({ collapsed: z.array(z.string()).default([]) }),
});
