import { useCallback, useEffect, useState } from "react";
import { bundledChangelog } from "./changelog.gen";
import { parseChangelog, type ChangelogRelease } from "./parse-changelog";

export type ChangelogState =
  | { status: "loading" }
  | { status: "ready"; releases: ChangelogRelease[] }
  | { status: "error" };

// Parsing the whole changelog is not free, so it happens once, on first open.
let cached: ChangelogRelease[] | null = null;

export interface Changelog {
  state: ChangelogState;
  reload: () => void;
}

/**
 * Reads the changelog bundled with the app at build time.
 *
 * Ganger makes no network calls of its own, so the notes always describe the
 * build that is running. A newer release arrives with its own notes through the
 * Wild OS Store.
 */
export function useChangelog(enabled: boolean): Changelog {
  const [state, setState] = useState<ChangelogState>(readCache);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    if (!cached) {
      const releases = parseChangelog(bundledChangelog);
      if (releases.length === 0) {
        setState({ status: "error" });
        return;
      }
      cached = releases;
    }
    setState({ status: "ready", releases: cached });
  }, [enabled, attempt]);

  const reload = useCallback(() => {
    cached = null;
    setAttempt((value) => value + 1);
  }, []);

  return { state, reload };
}

function readCache(): ChangelogState {
  return cached ? { status: "ready", releases: cached } : { status: "loading" };
}
