import { describe, expect, it } from "vitest";
import type { StreamItem } from "@/types/stream";
import { listRewindTargets } from "./rewind-targets";

const timestamp = new Date(0);

describe("listRewindTargets", () => {
  it("lists the messages a rewind can name, newest first", () => {
    const tail: StreamItem[] = [
      { kind: "user_message", id: "a", messageId: "a", text: "First", timestamp },
      { kind: "assistant_message", id: "b", text: "Done", timestamp },
    ];
    const head: StreamItem[] = [
      { kind: "user_message", id: "c", messageId: "c", text: "Second", timestamp },
      { kind: "user_message", id: "d", text: "Still sending", timestamp },
    ];
    expect(listRewindTargets(tail, head).map((item) => item.text)).toEqual(["Second", "First"]);
  });
});
