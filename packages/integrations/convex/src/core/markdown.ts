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

// Named character references that can spell part of a URL's scheme. The
// browser decodes them in an attribute; any other named reference before the
// path counts as a possible `:`.
const NAMED_REFERENCES: Record<string, string> = {
  amp: "&",
  colon: ":",
  Tab: "\t",
  NewLine: "\n",
  sol: "/",
  quest: "?",
  num: "#",
  period: ".",
};

/**
 * The URL as the browser reads its scheme. Marked keeps character references
 * in the URL, and the browser decodes them in the attribute
 * (`javascript&#58;…`, numeric ones also without the `;`). Percent-encoding
 * is decoded too, so an encoded scheme spelling (`%6Aavascript:`) counts as
 * that scheme. A literal `&` that starts no reference stays as it is.
 */
function decodeScheme(href: string): string {
  const references = href.replace(
    /&(?:#x([0-9a-f]+);?|#(\d+);?|([a-z][a-z0-9]*);)/gi,
    (_, hex?: string, decimal?: string, name?: string) => {
      if (name !== undefined) return NAMED_REFERENCES[name] ?? ":";
      const code = hex !== undefined ? parseInt(hex, 16) : Number(decimal);
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    },
  );
  let decoded = references;
  try {
    decoded = decodeURIComponent(references);
  } catch {
    // Not valid percent-encoding: the browser keeps it as written.
  }
  // The browser drops tabs and newlines anywhere in a URL, and control
  // characters and spaces (U+0000 to U+0020) around it.
  const url = decoded.replace(/[\t\n\r]/g, "");
  let start = 0;
  let end = url.length;
  while (start < end && url[start] <= " ") start++;
  while (end > start && url[end - 1] <= " ") end--;
  return url.slice(start, end);
}

/**
 * Whether a link or image URL can go into the page as it is. A URL without a
 * scheme (relative, `/path`, `#anchor`, `?query`) is safe; one with a scheme
 * only for http, https, mailto and tel.
 */
function isSafeUrl(href: string): boolean {
  const url = decodeScheme(href);
  const beforePath = url.split(/[/?#]/, 1)[0];
  if (!beforePath.includes(":")) return true;
  const lower = url.toLowerCase();
  return SAFE_SCHEMES.some((scheme) => lower.startsWith(scheme));
}

const marked = new Marked({
  async: false,
  gfm: true,
  breaks: true,
});

marked.use({
  // Marked passes text after an opening `<pre>`, `<code>`, `<kbd>` or
  // `<script>` through unescaped, as the raw content of that element. The
  // tags themselves are escaped below, so that text is ordinary text too.
  walkTokens(token) {
    if (token.type === "text" && "escaped" in token) token.escaped = false;
  },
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
