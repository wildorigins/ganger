export type PhoneErrorCode =
  | "not_found"
  | "conflict"
  | "not_supported"
  | "failed"
  | "merge_conflict";

/** What a phone is told when something it asked for did not happen. */
export class PhoneError extends Error {
  constructor(
    readonly code: PhoneErrorCode,
    message: string,
  ) {
    super(message);
    this.name = "PhoneError";
  }
}

export interface PhoneOption {
  id: string;
  label: string;
  primary: boolean;
}

export interface PhoneQuestion {
  requestId: string;
  text: string;
  options: PhoneOption[];
  freeText: boolean;
}

export interface PhoneNetworkAsk {
  requestId: string;
  host: string;
  holdUntil: string | null;
}

/** `idle` is a chat that waits for the user to say something. Only chats are ever idle. */
export type PhoneJobState = "needs_you" | "review" | "working" | "up_next" | "stopped" | "idle";
export type PhoneChecks = "passed" | "failed" | "running" | "none";

export interface PhoneJob {
  id: string;
  title: string;
  project: string;
  agent: string;
  agentName: string;
  state: PhoneJobState;
  since: string;
  part: { index: number; total: number } | null;
  line: string | null;
  question: PhoneQuestion | null;
  network: PhoneNetworkAsk | null;
  error: string | null;
  files: number | null;
  checks: PhoneChecks;
  waitsFor: number[];
  /** A conversation, not a job: it has nothing to review or merge. */
  chat: boolean;
}

export interface PhoneNamed {
  id: string;
  name: string;
}

export interface PhoneSnapshot {
  at: string;
  paused: boolean;
  working: number;
  needsYou: PhoneJob[];
  review: PhoneJob[];
  active: PhoneJob[];
  upNext: PhoneJob[];
  /** The open chats that are idle. One at work or with a question is with the jobs that are. */
  chats: PhoneJob[];
  projects: PhoneNamed[];
  project: string | null;
  agents: PhoneNamed[];
  agent: string | null;
}

export type PhoneToolIcon = "read" | "edit" | "run" | "search" | "web" | "other";

export interface PhoneTool {
  icon: PhoneToolIcon;
  text: string;
  result: string | null;
  failed: boolean;
}

export interface PhoneChatEntry {
  key: string;
  kind: "user" | "text" | "tools" | "note";
  text?: string;
  at?: string;
  tools?: PhoneTool[];
}

export interface PhoneAlert {
  id: string;
  kind: "question" | "network" | "review" | "error";
  job: string;
  title: string;
  project: string;
  agentName: string;
  text: string;
  options: PhoneOption[];
  freeText: boolean;
  requestId: string | null;
  host: string | null;
  at: string;
}

export function clip(text: string, limit: number): string {
  return text.length > limit ? `${text.slice(0, limit - 1).trimEnd()}…` : text;
}
