import { useGlobalSearchParams, usePathname, type Href } from "expo-router";
import { useEffect } from "react";
import { create } from "zustand";
import { buildBoardRoute } from "@/utils/host-routes";

interface SettingsReturnState {
  href: Href;
  setHref: (href: Href) => void;
}

/** Where "< Settings" goes back to: the last page the user was on before Settings. */
export const useSettingsReturnStore = create<SettingsReturnState>((set) => ({
  href: buildBoardRoute(),
  setHref: (href) => set({ href }),
}));

export function isSettingsPath(pathname: string): boolean {
  return pathname === "/settings" || pathname.startsWith("/settings/");
}

function withParams(pathname: string, params: Record<string, string | string[] | undefined>) {
  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    // Dynamic segments come back as params too; only real query values belong in the search.
    if (typeof value !== "string" || pathname.includes(encodeURIComponent(value))) continue;
    query.set(key, value);
  }
  const search = query.toString();
  return (search ? `${pathname}?${search}` : pathname) as Href;
}

/** Remembers every page outside Settings, so leaving Settings returns there. */
export function useTrackSettingsReturn(): void {
  const pathname = usePathname();
  const params = useGlobalSearchParams();
  const setHref = useSettingsReturnStore((state) => state.setHref);
  useEffect(() => {
    if (isSettingsPath(pathname) || pathname === "/") return;
    setHref(withParams(pathname, params));
  }, [params, pathname, setHref]);
}
