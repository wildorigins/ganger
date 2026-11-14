import { describe, expect, it } from "vitest";
import { buildSplashHtml, type SplashPageInput } from "./splash-page.js";

const content = {
  locale: "en" as const,
  status: "Opening your board",
  failed: false,
  noteStart: "Coding agents working side by side",
  noteEnd: "Keys stay on this PC",
  close: "Close",
  showDetails: "Show details",
};

function page(overrides: Partial<SplashPageInput> = {}): string {
  return buildSplashHtml({
    theme: "dark",
    reducedMotion: false,
    onWildOs: true,
    content,
    fontUrl: null,
    ...overrides,
  });
}

describe("buildSplashHtml", () => {
  it("never loads anything from the network", () => {
    const html = page({ fontUrl: "data:font/ttf;base64,AAAA" });
    expect(html).not.toMatch(/https?:\/\//);
    expect(html).toContain("default-src 'none'");
  });

  it("shows the Wild OS mark only on Wild OS", () => {
    expect(page({ onWildOs: true })).toContain('<div class="os">');
    expect(page({ onWildOs: false })).toContain('<div class="os" hidden>');
  });

  it("holds the bar still and drops the fade under reduced motion", () => {
    expect(page({ reducedMotion: true })).toMatch(/<html[^>]*class="still"/);
    expect(page({ reducedMotion: false })).not.toMatch(/<html[^>]*class="[^"]*still/);
    expect(page()).toContain("@media (prefers-reduced-motion: reduce)");
  });

  it("starts in the failure state when start-up already failed", () => {
    expect(page({ content: { ...content, failed: true } })).toMatch(/<html[^>]*class="failed"/);
  });

  it("escapes a project name", () => {
    const html = page({ content: { ...content, status: "Opening <b>x</b>" } });
    expect(html).toContain("Opening &lt;b&gt;x&lt;/b&gt;");
  });

  it("follows the theme", () => {
    expect(page({ theme: "light" })).toContain('data-theme="light"');
  });
});
