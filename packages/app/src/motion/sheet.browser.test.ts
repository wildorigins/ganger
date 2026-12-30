import { afterEach, expect, it } from "vitest";
import { SHINE_CLASS } from "./sheet.web";

afterEach(() => {
  delete document.documentElement.dataset.lessMotion;
  document.body.replaceChildren();
});

function loopsOf(className: string): string[] {
  const element = document.createElement("span");
  element.className = className;
  element.textContent = "Running npm test";
  document.body.append(element);
  return element.getAnimations().map((animation) => (animation as CSSAnimation).animationName);
}

it("passes a light along the words, unless the person asked for less motion", () => {
  expect(loopsOf(SHINE_CLASS)).toEqual(["gm-shine"]);
  document.documentElement.dataset.lessMotion = "";
  expect(loopsOf(SHINE_CLASS)).toEqual([]);
  expect(loopsOf("gm-wheel")).toEqual(["gm-turn"]);
});
