import { useFetchQuery } from "@/data/query";
import { getDesktopHost } from "@/desktop/host";

const NO_FONTS: string[] = [];

/** The monospaced fonts installed on this PC. A browser cannot list them, so there it is empty. */
export function useMonospacedFonts(): string[] {
  const list = getDesktopHost()?.fonts?.monospaced;
  const { data } = useFetchQuery({
    queryKey: ["monospacedFonts"],
    queryFn: async () => (await list?.()) ?? NO_FONTS,
    enabled: list !== undefined,
    dataShape: "value",
    staleTimeMs: 60_000,
  });
  return data ?? NO_FONTS;
}
