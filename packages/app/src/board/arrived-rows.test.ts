import { describe, expect, it } from "vitest";
import { arrivedRows } from "./arrived-rows";

const rows = (...ids: string[]) => ids.map((id) => ({ id, sent: false }));

describe("arrivedRows", () => {
  it("has the rows added at the end", () => {
    expect(arrivedRows(rows("a"), rows("a", "b", "c"))).toEqual(rows("b", "c"));
  });

  it("has the first message of a new chat, and none of a chat that loads", () => {
    expect(arrivedRows([], rows("a"))).toEqual(rows("a"));
    expect(arrivedRows([], rows("a", "b"))).toEqual([]);
  });

  it("leaves out older messages and a row that only changed its id", () => {
    expect(arrivedRows(rows("c", "d"), rows("a", "b", "c", "d"))).toEqual([]);
    expect(arrivedRows(rows("a", "sending"), rows("a", "sent"))).toEqual([]);
  });
});
