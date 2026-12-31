import { readFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { writePrivateFileAtomic } from "../private-files.js";
import { sha256 } from "./chunks.js";

/** One kind of thing both PCs keep the same, such as templates, by id. */
export interface KeptCollection {
  /** In a form that means the same on the other PC: no folders of this one. */
  read(): Promise<Map<string, unknown>>;
  /** Null takes it out. */
  write(id: string, value: unknown): Promise<void>;
}

const MarkSchema = z.object({
  at: z.number(),
  /** The version, the same on both PCs. */
  hash: z.string().nullable(),
  /** That version as it reads on this PC, which has folders of its own. */
  local: z.string().nullable().optional(),
});
type Mark = z.infer<typeof MarkSchema>;
const IndexSchema = z.record(z.string(), MarkSchema);
export type KeptIndex = z.infer<typeof IndexSchema>;

const ItemSchema = z.object({ key: z.string(), at: z.number(), value: z.unknown().nullable() });
export type KeptItem = z.infer<typeof ItemSchema>;

export const KeptOfferSchema = z.object({ index: IndexSchema });
export const KeptItemsSchema = z.object({ items: z.array(ItemSchema) });
export interface KeptAnswer {
  newer: KeptItem[];
  wanted: string[];
}

/**
 * Keeps settings the same on two PCs. Each thing carries the time it last changed, deleted ones
 * too, and the later change wins. Two PCs that were apart end up alike whoever speaks first.
 */
export class KeptSame {
  private marks = new Map<string, Mark>();
  private loaded = false;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly file: string;

  constructor(
    gangerHome: string,
    private readonly collections: Record<string, KeptCollection>,
    private readonly now: () => number = Date.now,
    /** Kinds the user keeps apart are neither offered nor taken. */
    private readonly isKept: (kind: string) => boolean = () => true,
  ) {
    this.file = path.join(gangerHome, "sharing", "kept-same.json");
  }

  /** True when something here changed since the last look. */
  scan(): Promise<boolean> {
    return this.inTurn(async () => (await this.look()).changed);
  }

  offer(): Promise<{ index: KeptIndex }> {
    return this.inTurn(async () => {
      await this.look();
      return {
        index: Object.fromEntries([...this.marks].filter(([key]) => this.collectionOf(key))),
      };
    });
  }

  answer(theirs: KeptIndex): Promise<KeptAnswer> {
    return this.inTurn(async () => {
      const { values } = await this.look();
      const newer = [...this.marks]
        .filter(([key, mark]) => this.collectionOf(key) && isLater(mark, theirs[key]))
        .map(([key, mark]) => ({ key, at: mark.at, value: values.get(key) ?? null }));
      const wanted = Object.keys(theirs).filter(
        (key) => this.collectionOf(key) && isLater(theirs[key]!, this.marks.get(key)),
      );
      return { newer, wanted };
    });
  }

  pick(keys: readonly string[]): Promise<KeptItem[]> {
    return this.inTurn(async () => {
      const { values } = await this.look();
      return keys.flatMap((key) => {
        const mark = this.marks.get(key);
        return mark ? [{ key, at: mark.at, value: values.get(key) ?? null }] : [];
      });
    });
  }

  apply(items: readonly KeptItem[]): Promise<void> {
    return this.inTurn(async () => {
      await this.look();
      const taken: KeptItem[] = [];
      for (const item of items) {
        const collection = this.collectionOf(item.key);
        const mine = this.marks.get(item.key);
        const mark = { at: item.at, hash: hashOf(item.value) };
        if (!collection || !isLater(mark, mine)) continue;
        await collection.write(item.key.slice(item.key.indexOf(":") + 1), item.value);
        this.marks.set(item.key, mark);
        taken.push(item);
      }
      if (taken.length === 0) return;
      // What it reads back as here is not a change of this PC's own.
      const values = await this.readAll();
      for (const { key, at } of taken) {
        const { hash } = this.marks.get(key)!;
        this.marks.set(key, { at, hash, local: hashOf(values.get(key) ?? null) });
      }
      await this.save();
    });
  }

  private collectionOf(key: string): KeptCollection | undefined {
    const kind = key.slice(0, Math.max(0, key.indexOf(":")));
    return this.isKept(kind) ? this.collections[kind] : undefined;
  }

  private async readAll(): Promise<Map<string, unknown>> {
    const values = new Map<string, unknown>();
    for (const [kind, collection] of Object.entries(this.collections)) {
      for (const [id, value] of await collection.read()) values.set(`${kind}:${id}`, value);
    }
    return values;
  }

  private async look(): Promise<{ changed: boolean; values: Map<string, unknown> }> {
    if (!this.loaded) {
      const text = await readFile(this.file, "utf8").catch(() => "{}");
      const parsed = IndexSchema.safeParse(JSON.parse(text));
      this.marks = new Map(Object.entries(parsed.success ? parsed.data : {}));
      this.loaded = true;
    }
    const values = await this.readAll();
    const at = this.now();
    let changed = false;
    for (const key of new Set([...values.keys(), ...this.marks.keys()])) {
      const hash = hashOf(values.get(key) ?? null);
      const mark = this.marks.get(key);
      if (mark && (mark.local === undefined ? mark.hash : mark.local) === hash) continue;
      this.marks.set(key, { at, hash, local: hash });
      changed = true;
    }
    if (changed) await this.save();
    return { changed, values };
  }

  private async save(): Promise<void> {
    await writePrivateFileAtomic(this.file, JSON.stringify(Object.fromEntries(this.marks)));
  }

  private inTurn<T>(run: () => Promise<T>): Promise<T> {
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }
}

/** The hash settles a tie the same way on both PCs. */
function isLater(a: Mark, b: Mark | undefined): boolean {
  if (!b) return true;
  if (a.hash === b.hash) return false;
  return a.at > b.at || (a.at === b.at && (a.hash ?? "") > (b.hash ?? ""));
}

function hashOf(value: unknown): string | null {
  return value === null ? null : sha256(JSON.stringify(sorted(value)));
}

function sorted(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sorted);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(
    Object.entries(value)
      .toSorted(([a], [b]) => (a < b ? -1 : 1))
      .map(([key, entry]) => [key, sorted(entry)]),
  );
}
