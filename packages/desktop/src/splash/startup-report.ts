import { parseSplashLanguage, type SplashLanguage } from "./splash-strings.js";
import type { StartupReport } from "./startup-splash-controller.js";

export interface RendererStartupReport extends StartupReport {
  language?: SplashLanguage;
}

/** Validates what the renderer sends over `ganger:startup:report`. */
export function readStartupReport(input: unknown): RendererStartupReport {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return {};
  const record = input as Record<string, unknown>;
  const report: RendererStartupReport = {};
  if (typeof record.checkingAgents === "boolean") report.checkingAgents = record.checkingAgents;
  if (
    typeof record.runningJobs === "number" &&
    Number.isFinite(record.runningJobs) &&
    record.runningJobs >= 0
  ) {
    report.runningJobs = Math.floor(record.runningJobs);
  }
  if (record.failure === "service" || record.failure === null) report.failure = record.failure;
  const language = parseSplashLanguage(record.language);
  if (language) report.language = language;
  return report;
}
