import React, { act, useMemo, useRef } from "react";
import { createRoot, type Root } from "react-dom/client";
import { ScrollView, View } from "react-native";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { useKeptScroll, useKeptScrollStore } from "./kept-scroll";

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

let root: Root;
let host: HTMLDivElement;

function Chat({ height }: { height: number }) {
  const scroll = useRef<ScrollView>(null);
  const { scrollProps } = useKeptScroll("host:agent", scroll);
  const style = useMemo(() => ({ height }), [height]);
  return (
    <ScrollView ref={scroll} testID="chat" {...scrollProps}>
      <View style={style} />
    </ScrollView>
  );
}

const wait = (ms: number) => act(() => new Promise<void>((resolve) => setTimeout(resolve, ms)));
const show = (height: number) => act(() => root.render(<Chat height={height} />));
const chat = () => host.querySelector<HTMLElement>('[data-testid="chat"]')!;
const left = () => chat().scrollHeight - chat().clientHeight - chat().scrollTop;

beforeEach(async () => {
  useKeptScrollStore.setState({ places: {} });
  host = document.createElement("div");
  host.style.cssText = "display:flex;flex-direction:column;width:500px;height:300px";
  document.body.appendChild(host);
  root = createRoot(host);
  show(2000);
  await wait(600);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
});

describe("a chat at its end", () => {
  it("starts at the end", () => {
    expect(left()).toBeLessThanOrEqual(1);
  });

  it("stays there while replies grow and rows fold, with nobody scrolling", async () => {
    let height = 2000;
    for (let step = 0; step < 90; step += 1) {
      // Every third step a row folds away, as a finished tool call does.
      height += step % 3 === 2 ? -90 : 70;
      show(height);
      await wait(20 + ((step * 37) % 90));
      expect(useKeptScrollStore.getState().places).toEqual({});
    }
    await wait(700);
    expect(left()).toBeLessThanOrEqual(1);
  });

  it("stops following when the scrollbar is dragged up", async () => {
    chat().dispatchEvent(new PointerEvent("pointerdown", { button: 0, bubbles: true }));
    await wait(1200);
    chat().scrollTop -= 200;
    await wait(200);
    window.dispatchEvent(new PointerEvent("pointerup", { button: 0 }));
    show(2300);
    await wait(700);
    expect(left()).toBeGreaterThan(400);
  });

  it("stops following when the reader scrolls up, and follows again from the end", async () => {
    chat().dispatchEvent(new WheelEvent("wheel", { deltaY: -200, bubbles: true }));
    chat().scrollTop -= 200;
    await wait(200);
    show(2300);
    await wait(700);
    expect(left()).toBeGreaterThan(400);
    chat().scrollTop = chat().scrollHeight;
    await wait(200);
    show(2600);
    await wait(700);
    expect(left()).toBeLessThanOrEqual(1);
  });
});
