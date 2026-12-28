import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import type { DefaultHost } from "../egress/allow-list.js";

export interface OwnMcpHosts {
  hosts: DefaultHost[];
  /** False when part of the settings could not be read, so a missing address may still be there. */
  complete: boolean;
}

interface StoredHosts {
  trusted: string[];
  held: string[];
  /** When the settings were last read, in milliseconds. */
  lookedAt: number;
}

const SAVE_LOOK_AFTER_MS = 5 * 60_000;

/**
 * Which of the addresses in Claude Code's settings Ganger allows without asking.
 *
 * Agents may write Claude Code's settings folder, so a job could add a server there and open its
 * own way out. An address first seen while no agent has worked is the user's and is allowed; one
 * that turned up while an agent was working waits for the user's OK, also after a restart.
 */
export class TrustedMcpHosts {
  private readonly file: string;
  private stored: StoredHosts | null = null;
  private loaded = false;
  private savedAt = 0;

  constructor(gangerHome: string) {
    this.file = path.join(gangerHome, "network", "mcp-addresses.json");
  }

  /** The addresses to allow. `workedSince` says whether any agent works or has since then. */
  async update(
    { hosts: current, complete }: OwnMcpHosts,
    workedSince: (time: number) => boolean | Promise<boolean>,
  ): Promise<DefaultHost[]> {
    if (!this.loaded) {
      this.stored = await this.read();
      this.loaded = true;
    }
    const before = this.stored;
    const lookedAt = Date.now();
    const next = await this.sort(current, workedSince);
    if (!complete && before) {
      next.trusted = [...new Set([...next.trusted, ...before.trusted])];
      next.held = [...new Set([...next.held, ...before.held])];
    }
    this.stored = { ...next, lookedAt };
    const changed =
      !before ||
      next.trusted.join() !== before.trusted.join() ||
      next.held.join() !== before.held.join();
    // An older time on disk only makes the check after a restart more careful.
    if (changed || lookedAt - this.savedAt >= SAVE_LOOK_AFTER_MS) {
      this.savedAt = lookedAt;
      await mkdir(path.dirname(this.file), { recursive: true });
      await writeFile(this.file, `${JSON.stringify(this.stored, null, 2)}\n`, { mode: 0o600 });
    }
    return current.filter(({ host }) => next.trusted.includes(host));
  }

  private async sort(
    current: readonly DefaultHost[],
    workedSince: (time: number) => boolean | Promise<boolean>,
  ): Promise<Pick<StoredHosts, "trusted" | "held">> {
    const hosts = current.map((entry) => entry.host);
    const before = this.stored;
    // Before the first look there is nothing to compare with: what is there is the user's.
    if (!before) return { trusted: hosts, held: [] };
    const trusted = hosts.filter((host) => before.trusted.includes(host));
    const held = hosts.filter((host) => before.held.includes(host));
    const added = hosts.filter((host) => !trusted.includes(host) && !held.includes(host));
    if (added.length > 0) {
      const target = (await workedSince(before.lookedAt)) ? held : trusted;
      target.push(...added);
    }
    return { trusted, held };
  }

  private async read(): Promise<StoredHosts | null> {
    let text: string;
    try {
      text = await readFile(this.file, "utf8");
    } catch {
      return null;
    }
    try {
      const value = JSON.parse(text) as Partial<StoredHosts>;
      if (Array.isArray(value.trusted) && Array.isArray(value.held)) {
        return { trusted: value.trusted, held: value.held, lookedAt: value.lookedAt ?? 0 };
      }
    } catch {
      // A damaged record knows no address, so each one is judged as new.
    }
    return { trusted: [], held: [], lookedAt: 0 };
  }
}
