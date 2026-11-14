import type { Href } from "expo-router";

/** Project setup lives at /project/<name>/setup, named the way the rail names projects. */
export function buildProjectSetupRoute(projectName: string): Href {
  return `/project/${encodeURIComponent(projectName)}/setup` as Href;
}

export function projectNameFromSetupPath(pathname: string): string | null {
  const match = /^\/project\/([^/]+)\/setup\/?$/.exec(pathname);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]!);
  } catch {
    return null;
  }
}
