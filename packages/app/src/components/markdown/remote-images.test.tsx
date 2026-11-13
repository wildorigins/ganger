/**
 * @vitest-environment jsdom
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { parseMarkdown } from "react-native-enriched-markdown/src/web/parseMarkdown";
import type { ASTNode } from "react-native-enriched-markdown/src/web/types";
import { afterEach, describe, expect, it, vi } from "vitest";
import { classifyAssistantFileLink } from "@/assistant-file-links";
import { getMarkdownImageStatus } from "./image-decoding";
import {
  isRemoteMarkdownImage,
  markdownImageLoadUrl,
  parseMarkdownImageLoadUrl,
  prepareMarkdownSource,
} from "./source";

const getSize = vi.hoisted(() =>
  vi.fn((_uri: string, success: (width: number, height: number) => void) => success(10, 10)),
);

vi.mock("react-native", () => ({ Image: { getSize } }));
vi.mock("@/constants/platform", () => ({ isWeb: true }));
vi.mock("@/attachments/service", () => ({
  persistAttachmentFromBytes: vi.fn(async (input: { id: string; mimeType: string }) => ({
    id: input.id,
    mimeType: input.mimeType,
  })),
  resolveAttachmentPreviewUrl: vi.fn(async () => "blob:local-preview"),
  releaseAttachmentPreviewUrl: vi.fn(async () => {}),
}));
vi.mock("@/attachments/gc-retention", () => ({
  retainAttachmentForGarbageCollection: () => () => {},
}));

const REMOTE = "https://tracker.example.com/pixel.png";
const DEFERRED = (sources: string[]) => ({ sources: new Set(sources), loadLabel: "Load image" });

function collect(tree: ASTNode, type: string): ASTNode[] {
  const found: ASTNode[] = [];
  const visit = (node: ASTNode) => {
    if (node.type === type) found.push(node);
    node.children?.forEach(visit);
  };
  visit(tree);
  return found;
}

async function parse(markdown: string) {
  return parseMarkdown(markdown, { hardSoftBreaks: true, latexMath: false });
}

describe("remote Markdown image placeholders", () => {
  it("treats only http and https sources as remote", () => {
    expect(isRemoteMarkdownImage(REMOTE)).toBe(true);
    expect(isRemoteMarkdownImage(" HTTP://example.com/a.png")).toBe(true);
    expect(isRemoteMarkdownImage("data:image/png;base64,AAAA")).toBe(false);
    expect(isRemoteMarkdownImage("blob:local")).toBe(false);
    expect(isRemoteMarkdownImage("file:///repo/a.png")).toBe(false);
    expect(isRemoteMarkdownImage("assets/a.png")).toBe(false);
  });

  it("round-trips the load action URL and never reads it as a file link", () => {
    const url = markdownImageLoadUrl(`${REMOTE}?a=1&b=(2)`);
    expect(parseMarkdownImageLoadUrl(url)).toBe(`${REMOTE}?a=1&b=(2)`);
    expect(parseMarkdownImageLoadUrl("https://example.com")).toBeNull();
    expect(
      classifyAssistantFileLink(url, {
        workspaceRoot: "/repo",
        decodeHref: true,
        explicitLink: true,
      }),
    ).toBeNull();
  });

  it("leaves no image for the library to fetch and offers a load link with the alt text", async () => {
    const prepared = prepareMarkdownSource(`Before\n![Build graph](${REMOTE})\nAfter`);
    const markdown = prepared.render(new Map(), new Set(), new Set(), DEFERRED([REMOTE]));
    expect(markdown).not.toContain(`](${REMOTE}`);
    const tree = await parse(markdown);
    expect(collect(tree, "Image")).toEqual([]);
    const links = collect(tree, "Link");
    expect(links.map((link) => link.attributes?.url)).toEqual([markdownImageLoadUrl(REMOTE)]);
    expect(markdown).toContain("*Build graph*");
  });

  it("falls back to the host name when the image has no alt text", () => {
    const prepared = prepareMarkdownSource(`![](${REMOTE})`);
    expect(prepared.render(new Map(), new Set(), new Set(), DEFERRED([REMOTE]))).toContain(
      "*tracker\\.example\\.com*",
    );
  });

  it("keeps a linked image's outer link and shows only its label", async () => {
    const prepared = prepareMarkdownSource(`[![CI](${REMOTE})](https://example.com/ci)`);
    const tree = await parse(prepared.render(new Map(), new Set(), new Set(), DEFERRED([REMOTE])));
    expect(collect(tree, "Image")).toEqual([]);
    expect(collect(tree, "Link").map((link) => link.attributes?.url)).toEqual([
      "https://example.com/ci",
    ]);
  });

  it("only defers the images it is told to, so each loads on its own", async () => {
    const other = "https://example.com/b.png";
    const prepared = prepareMarkdownSource(`![A](${REMOTE})\n\n![B](${other})`);
    const tree = await parse(prepared.render(new Map(), new Set(), new Set(), DEFERRED([other])));
    expect(collect(tree, "Image").map((image) => image.attributes?.url)).toEqual([REMOTE]);
  });

  it("reports a deferred image as deferred rather than unavailable", () => {
    expect(
      getMarkdownImageStatus({
        deferred: true,
        canAcquire: false,
        url: undefined,
        acquisitionFailed: false,
        decodeFailed: false,
        decoded: false,
      }),
    ).toBe("deferred");
  });
});

describe("useMarkdownSource remote image loading", () => {
  afterEach(() => {
    cleanup();
    getSize.mockClear();
  });

  function wrapper({ children }: { children: ReactNode }) {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
  }

  it("does not fetch a remote image until the user loads it, while local images load at once", async () => {
    const { useMarkdownSource } = await import("./images");
    const local = "data:image/png;base64,iVBORw0KGgo=";
    const readFile = vi.fn(async () => ({
      kind: "image" as const,
      mime: "image/png",
      path: "/repo/shot.png",
      size: 4,
      modifiedAt: "2026-01-01T00:00:00.000Z",
      bytes: new Uint8Array([1, 2, 3, 4]),
    }));
    const text = `![Remote](${REMOTE})\n\n![Inline](${local})\n\n![Shot](/repo/shot.png)`;
    const { result } = renderHook(
      () => {
        const [loaded, setLoaded] = useState<ReadonlySet<string>>(() => new Set());
        const source = useMarkdownSource(
          text,
          { client: { readFile } as never, workspaceRoot: "/repo", serverId: "host" },
          {},
          { loaded, loadLabel: "Load image" },
        );
        return { source, load: (url: string) => setLoaded(new Set([url])) };
      },
      { wrapper },
    );

    await waitFor(() => {
      expect(getSize.mock.calls.map(([uri]) => uri).sort()).toEqual(
        ["blob:local-preview", local].sort(),
      );
    });
    expect(readFile).toHaveBeenCalledWith("/repo", "/repo/shot.png");
    expect(result.current.source.markdown).not.toContain(`](${REMOTE}`);
    expect(result.current.source.markdown).toContain(markdownImageLoadUrl(REMOTE));

    act(() => result.current.load(REMOTE));

    await waitFor(() => {
      expect(getSize.mock.calls.map(([uri]) => uri)).toContain(REMOTE);
    });
    await waitFor(() => {
      expect(result.current.source.markdown).toContain(`![Remote](${REMOTE})`);
    });
    expect(result.current.source.markdown).not.toContain(markdownImageLoadUrl(REMOTE));
  });
});
