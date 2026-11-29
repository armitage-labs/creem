import { Marked, type Tokens } from "marked";

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]);
}

const SAFE_SCHEMES = ["http:", "https:", "mailto:", "tel:"];

/**
 * Whether a link or image URL can go into the page as it is.
 *
 * A URL without a scheme (relative, `/path`, `#anchor`, `?query`) is safe.
 * One with a scheme is safe only for http, https, mailto and tel. Marked
 * keeps character references in the URL and the browser decodes them in the
 * attribute (`javascript&#58;…`), so a `&` before the first `/`, `?` or `#`
 * counts as a scheme too, and has to match one of the safe ones as written.
 */
function isSafeUrl(href: string): boolean {
  const url = href.trim();
  const beforePath = url.split(/[/?#]/, 1)[0];
  if (!beforePath.includes(":") && !beforePath.includes("&")) return true;
  const lower = url.toLowerCase();
  return SAFE_SCHEMES.some((scheme) => lower.startsWith(scheme));
}

const marked = new Marked({
  async: false,
  gfm: true,
  breaks: true,
});

marked.use({
  renderer: {
    // Raw HTML in a description shows as text: descriptions are Markdown,
    // and markup in them could inject elements or script into the page.
    html({ text, block }: Tokens.HTML | Tokens.Tag) {
      const escaped = escapeHtml(text);
      return block ? `<p>${escaped}</p>\n` : escaped;
    },
    link(token: Tokens.Link) {
      if (isSafeUrl(token.href)) return false;
      return this.parser.parseInline(token.tokens);
    },
    image(token: Tokens.Image) {
      if (isSafeUrl(token.href)) return false;
      return escapeHtml(token.text);
    },
  },
});

/**
 * Render a markdown string to HTML.
 *
 * Intended for short product/plan descriptions synced from Creem. Returns an
 * empty string for nullish input. Raw HTML is escaped and shows as text, and
 * links or images with a scheme other than http, https, mailto or tel render
 * as their text, so the result is safe to insert as HTML.
 */
export function renderMarkdown(md: string | undefined | null): string {
  if (!md) return "";
  return marked.parse(md) as string;
}

/**
 * Render a markdown string to inline HTML (no wrapping `<p>` tags).
 *
 * Useful for single-line titles or short labels. Escapes raw HTML and unsafe
 * URLs as `renderMarkdown` does.
 */
export function renderMarkdownInline(md: string | undefined | null): string {
  if (!md) return "";
  return marked.parseInline(md) as string;
}
