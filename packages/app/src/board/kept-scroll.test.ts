import { describe, expect, it, test } from "vitest";
import { rememberPlace, stillFollowing } from "./kept-scroll";

test("a chat left at its end is forgotten, and only the newest places are kept", () => {
  let places = {};
  for (let index = 0; index < 120; index += 1) {
    places = rememberPlace(places, `s:${index}`, { top: index, height: 900 });
  }
  expect(Object.keys(places)).toHaveLength(100);
  expect(places).not.toHaveProperty("s:19");
  expect(rememberPlace(places, "s:119", null)).not.toHaveProperty("s:119");
});

describe("stillFollowing", () => {
  it("keeps to the end while a reply grows, and stops once the reader moves up", () => {
    expect(stillFollowing({ following: true, left: 400, movedUp: false })).toBe(true);
    expect(stillFollowing({ following: true, left: 400, movedUp: true })).toBe(false);
    expect(stillFollowing({ following: false, left: 400, movedUp: false })).toBe(false);
    expect(stillFollowing({ following: false, left: 10, movedUp: false })).toBe(true);
  });
});
