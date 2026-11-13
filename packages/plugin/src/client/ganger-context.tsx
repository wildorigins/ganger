import type { PluginGangerApi } from "./reference-api.js";
import { createContext, useContext, type ReactNode } from "react";

const GangerApiContext = createContext<PluginGangerApi | null>(null);

export function useGangerContextValue(): PluginGangerApi | null {
  return useContext(GangerApiContext);
}

export function GangerApiProvider({
  children,
  ganger,
}: {
  children: ReactNode;
  ganger: PluginGangerApi;
}) {
  return <GangerApiContext.Provider value={ganger}>{children}</GangerApiContext.Provider>;
}

export function useGanger(): PluginGangerApi {
  const ganger = useGangerContextValue();
  if (!ganger) throw new Error("useGanger must run inside a contributed plugin surface");
  return ganger;
}
