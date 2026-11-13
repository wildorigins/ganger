export const MARKDOWN_COPY_TAG_ATTRIBUTE = "data-ganger-markdown-tag";
export const MARKDOWN_COPY_IGNORE_ATTRIBUTE = "data-ganger-markdown-ignore";
export const MARKDOWN_COPY_LIST_MARKER_ATTRIBUTE = "data-ganger-markdown-list-marker";
export const MARKDOWN_COPY_UNWRAP_ATTRIBUTE = "data-ganger-markdown-unwrap";
export const MARKDOWN_COPY_LIST_START_ATTRIBUTE = "data-ganger-markdown-list-start";
export const MARKDOWN_COPY_LANGUAGE_ATTRIBUTE = "data-ganger-markdown-language";
export const MARKDOWN_COPY_ALIGN_ATTRIBUTE = "data-ganger-markdown-align";
export const MARKDOWN_COPY_SRC_ATTRIBUTE = "data-ganger-markdown-src";
export const MARKDOWN_COPY_ALT_ATTRIBUTE = "data-ganger-markdown-alt";

/**
 * Trailing line breaks, with any indentation that followed the last one.
 *
 * Both ways of copying code strip these, for the same reason: pasting a trailing
 * newline into a terminal runs the last line. A fence body always ends in one, and
 * ends in several when the author left blank lines before the closing fence; a
 * selection picks one up whenever it overshoots the end of a rendered line.
 */
export const TRAILING_CODE_LINE_BREAKS = /(\r?\n[ \t]*)+$/;

export const markdownCopyDataSet = {
  code: { gangerMarkdownTag: "code" },
  pre: { gangerMarkdownTag: "pre" },
  ignore: { gangerMarkdownIgnore: "true" },
} as const;

export function markdownCopyCodeBlockDataSet(language: string | null | undefined) {
  const fenceLanguage = language?.trim().split(/\s+/)[0];
  return {
    ...markdownCopyDataSet.pre,
    ...(fenceLanguage ? { gangerMarkdownLanguage: fenceLanguage } : {}),
  } as const;
}

export const MARKDOWN_COPY_IMAGE_SOURCES_ATTRIBUTE = "data-ganger-markdown-image-sources";
export function markdownCopyImageSourcesDataSet(sources: Record<string, string>) {
  return { gangerMarkdownImageSources: JSON.stringify(sources) };
}
