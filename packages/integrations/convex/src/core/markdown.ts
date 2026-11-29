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

/**
 * Escape plain text for HTML, keeping the character references it already
 * has (`&amp;`, `&#65;`), so they show as the characters they spell.
 */
function escapeText(text: string): string {
  return text.replace(/&(?!#?\w+;)|[<>"']/g, (char) => HTML_ESCAPES[char]);
}

const SAFE_SCHEMES = ["http:", "https:", "mailto:", "tel:"];

// An ASCII scheme at the start of the URL, as the browser parses it.
const SCHEME = /^([a-zA-Z][a-zA-Z0-9+.-]*):/;

// The named character references that spell a character of a scheme, or one
// the browser drops from a URL, and `&amp;`. In an attribute the browser
// decodes them only with the `;`. Any other named reference stays as
// written, and makes the URL unsafe where it could spell part of a scheme
// (see `isSafeUrl`), so a reference missing here fails closed.
const NAMED_REFERENCES: Record<string, string> = {
  amp: "&",
  colon: ":",
  plus: "+",
  period: ".",
  fjlig: "fj",
  Tab: "\t",
  NewLine: "\n",
};

// A named character reference, as the browser reads one in an attribute.
const NAMED_REFERENCE = /&[a-zA-Z][a-zA-Z0-9]*;/;

/**
 * The URL Marked writes into the attribute: `encodeURI`, with `%25` turned
 * back into `%` (Marked's `cleanUrl`). `null` when it can't be encoded, and
 * Marked then renders the text alone.
 */
function emittedUrl(href: string): string | null {
  try {
    return encodeURI(href).replace(/%25/g, "%");
  } catch {
    return null;
  }
}

/**
 * The emitted URL as the browser reads its scheme. The browser decodes
 * character references in the attribute (`javascript&#58;…`, numeric ones
 * also without the `;`), then drops tabs and newlines and trims spaces and
 * control characters. It doesn't percent-decode before reading the scheme,
 * so neither does this: `guide%3Ainstall.html` is a relative path, and so is
 * `%20notes:chapter`, a literal space Marked encoded.
 */
function decodeScheme(attribute: string): string {
  const decoded = attribute.replace(
    /&(?:#[xX]([0-9a-fA-F]+);?|#(\d+);?|([a-zA-Z][a-zA-Z0-9]*);)/g,
    (reference, hex?: string, decimal?: string, name?: string) => {
      if (name !== undefined) return NAMED_REFERENCES[name] ?? reference;
      const code = hex !== undefined ? parseInt(hex, 16) : Number(decimal);
      return code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : "\uFFFD";
    },
  );
  // The browser drops tabs and newlines anywhere in a URL, and control
  // characters and spaces (U+0000 to U+0020) around it. Literal ones are
  // percent-encoded by now, so only those spelled as references remain.
  const url = decoded.replace(/[\t\n\r]/g, "");
  let start = 0;
  let end = url.length;
  while (start < end && url[start] <= " ") start++;
  while (end > start && url[end - 1] <= " ") end--;
  return url.slice(start, end);
}

/**
 * Whether a link or image URL can go into the page as it is. A URL that
 * doesn't start with a scheme once the browser decoded it is relative
 * (`/path`, `#anchor`, `?query`, `%72ead:guide`) and safe; one that does is
 * safe only for http, https, mailto and tel.
 */
function isSafeUrl(href: string): boolean {
  const attribute = emittedUrl(href);
  if (attribute === null) return true;
  const url = decodeScheme(attribute);
  // A named reference this doesn't decode, before the first `/`, `?` or
  // `#`, could spell a scheme: unsafe.
  if (NAMED_REFERENCE.test(url.split(/[/?#]/, 1)[0])) return false;
  const scheme = SCHEME.exec(url)?.[1];
  return (
    scheme === undefined || SAFE_SCHEMES.includes(`${scheme.toLowerCase()}:`)
  );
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
      // The alt text as plain text, as the image would have shown it.
      return escapeText(
        this.parser.parseInline(token.tokens, this.parser.textRenderer),
      );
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
