import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

/** One refused request: when, where to, and which agent tried. */
export interface BlockedRequest {
  host: string;
  at: string;
  agentId: string | null;
}

export interface HostCount {
  allowed: number;
  blocked: number;
}

interface ActivityFile {
  day: string;
  hosts: Record<string, HostCount>;
  blocked: BlockedRequest[];
}

const MAX_BLOCKED = 200;
const SAVE_DELAY_MS = 2_000;

export function localDay(date: Date): string {
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * Today's outbound requests from agents, counted per host, and the refused ones
 * listed. A new day starts empty. Kept in `network/activity.json` so a daemon
 * restart does not lose the day.
 */
export class EgressActivity {
  private state: ActivityFile;
  private saveTimer: NodeJS.Timeout | null = null;
  private saving: Promise<void> = Promise.resolve();

  constructor(
    private readonly file: string | null,
    private readonly now: () => Date = () => new Date(),
  ) {
    this.state = { day: localDay(this.now()), hosts: {}, blocked: [] };
  }

  async load(): Promise<void> {
    if (!this.file) return;
    try {
      const parsed = JSON.parse(await readFile(this.file, "utf8")) as Partial<ActivityFile>;
      if (parsed.day === localDay(this.now()) && parsed.hosts && Array.isArray(parsed.blocked)) {
        this.state = { day: parsed.day, hosts: parsed.hosts, blocked: parsed.blocked };
      }
    } catch {
      // No file yet, or one from an older format: start the day empty.
    }
  }

  record(host: string, allowed: boolean, agentId: string | null): void {
    this.rollOver();
    const count = (this.state.hosts[host] ??= { allowed: 0, blocked: 0 });
    if (allowed) count.allowed += 1;
    else {
      count.blocked += 1;
      this.state.blocked.unshift({ host, at: this.now().toISOString(), agentId });
      this.state.blocked.length = Math.min(this.state.blocked.length, MAX_BLOCKED);
    }
    this.scheduleSave();
  }

  /** Forgets today's refusals of a host, once the user allows it. */
  clearBlocked(host: string): void {
    this.rollOver();
    this.state.blocked = this.state.blocked.filter((entry) => entry.host !== host);
    const count = this.state.hosts[host];
    if (count) count.blocked = 0;
    this.scheduleSave();
  }

  today(): { hosts: Record<string, HostCount>; blocked: BlockedRequest[] } {
    this.rollOver();
    return { hosts: this.state.hosts, blocked: this.state.blocked };
  }

  async flush(): Promise<void> {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
      this.saving = this.saving.then(() => this.save());
    }
    await this.saving;
  }

  private rollOver(): void {
    const day = localDay(this.now());
    if (day !== this.state.day) this.state = { day, hosts: {}, blocked: [] };
  }

  private scheduleSave(): void {
    if (!this.file || this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      this.saving = this.saving.then(() => this.save());
    }, SAVE_DELAY_MS);
    this.saveTimer.unref();
  }

  private async save(): Promise<void> {
    if (!this.file) return;
    try {
      await mkdir(path.dirname(this.file), { recursive: true });
      const temporary = `${this.file}.tmp`;
      await writeFile(temporary, JSON.stringify(this.state), { mode: 0o600 });
      await rename(temporary, this.file);
    } catch {
      // Counting must never break an agent's request; the next save tries again.
    }
  }
}
