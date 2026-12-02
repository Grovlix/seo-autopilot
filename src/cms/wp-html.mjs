// HTML <-> Markdown for WordPress post bodies (the rendered HTML of the public REST API). Pure, no dependencies.
//
// Supported both ways (each block is checked: rendered back to HTML and compared with the original):
//   headings h1-h6 (an id is kept as "## Title {#id}"), paragraphs, bold (strong/b), italic (em/i), inline code, links
//   (href only), inline images (src, alt), hard line breaks (<br>, written "\" at the end of a line), bullet and numbered
//   lists (nested lists of single-line items), block quotes made of paragraphs, horizontal rules, code blocks (pre > code),
//   and a figure holding one image (src, alt).
// Everything else is kept verbatim between <!--raw-html--> and <!--/raw-html--> lines (an "opaque" block): tables, divs,
// sections, scripts, styles, iframes, a whole pasted HTML document, and any supported element that carries attributes
// this format cannot hold (class, style, target, rel, width, srcset...). Opaque blocks come back byte for byte.
//
// Not kept by the Markdown form (the round-trip comparison ignores these, so they are lost when Markdown is turned back
// into HTML): WordPress's default block classes (wp-block-heading, wp-block-paragraph, wp-block-list, wp-block-quote,
// wp-block-separator, wp-block-code, wp-block-image), the b/strong and i/em distinction, HTML entities versus the same
// characters (&#8217; becomes ’), and whitespace between and inside blocks.

const VOID = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "source", "track", "wbr"]);
const RAW_TEXT = new Set(["script", "style", "textarea", "title"]);
const CLOSES_P = new Set(["address", "article", "aside", "blockquote", "div", "dl", "fieldset", "figure", "footer", "form", "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "main", "nav", "ol", "p", "pre", "section", "table", "ul"]);
export const DEFAULT_CLASSES = new Set(["wp-block-heading", "wp-block-paragraph", "wp-block-list", "wp-block-quote", "wp-block-separator", "wp-block-code", "wp-block-image"]);
export const RAW_OPEN = "<!--raw-html-->";
export const RAW_CLOSE = "<!--/raw-html-->";

// ------------------------------------------------------------------------------------------------ HTML parsing

const ENTITIES = { amp: "&", lt: "<", gt: ">", quot: "\"", apos: "'", nbsp: " ", hellip: "…", ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”", laquo: "«", raquo: "»", copy: "©", reg: "®", trade: "™", times: "×", middot: "·", bull: "•", shy: "­" };

/** Decode HTML character references. Unknown named references stay as written. */
export function decodeEntities(s) {
  return String(s).replace(/&(#[0-9]+|#[xX][0-9a-fA-F]+|[A-Za-z][A-Za-z0-9]*);/g, (all, e) => {
    if (e[0] === "#") {
      const cp = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : all;
    }
    return Object.hasOwn(ENTITIES, e) ? ENTITIES[e] : all;
  });
}

const TAG = /^<([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^\s"'>\/=]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>"']+))?)*)\s*(\/?)>/;
const ATTR = /([^\s"'>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>"']+)))?/g;

/**
 * A forgiving HTML parser: elements, text and comments, each with its [start, end) offsets in the source so a block can
 * be copied verbatim. Implied ends: a block element closes an open <p>, an <li> closes an open <li>. Stray end tags are
 * ignored; elements left open end at the end of the input.
 */
export function parseHtml(html) {
  const src = String(html ?? "");
  const root = { type: "root", children: [], start: 0, end: src.length };
  const stack = [root];
  const top = () => stack[stack.length - 1];
  const close = (i, at) => { while (stack.length - 1 >= i) { stack.pop().end = at; } };
  const openIndex = (tag) => { for (let i = stack.length - 1; i > 0; i--) if (stack[i].tag === tag) return i; return -1; };
  let i = 0;
  while (i < src.length) {
    if (src.startsWith("<!--", i)) {
      const e = src.indexOf("-->", i + 4);
      const end = e < 0 ? src.length : e + 3;
      top().children.push({ type: "comment", text: src.slice(i + 4, e < 0 ? src.length : e), start: i, end });
      i = end; continue;
    }
    if (src.startsWith("<!", i) || src.startsWith("<?", i)) {
      const e = src.indexOf(">", i);
      const end = e < 0 ? src.length : e + 1;
      top().children.push({ type: "comment", text: src.slice(i, end), start: i, end, decl: true });
      i = end; continue;
    }
    const endTag = src.slice(i).match(/^<\/([a-zA-Z][a-zA-Z0-9-]*)\s*>/);
    if (endTag) {
      const at = openIndex(endTag[1].toLowerCase());
      if (at > 0) close(at, i + endTag[0].length);
      i += endTag[0].length; continue;
    }
    const m = src[i] === "<" ? src.slice(i).match(TAG) : null;
    if (m) {
      const tag = m[1].toLowerCase();
      if ((CLOSES_P.has(tag) && top().tag === "p")) close(stack.length - 1, i);
      if (tag === "li" && top().tag === "li") close(stack.length - 1, i);
      const attrs = [];
      for (const a of m[2].matchAll(ATTR)) attrs.push([a[1].toLowerCase(), decodeEntities(a[2] ?? a[3] ?? a[4] ?? "")]);
      const el = { type: "el", tag, attrs, children: [], start: i, end: i + m[0].length };
      top().children.push(el);
      i += m[0].length;
      if (VOID.has(tag) || m[3]) continue;
      if (RAW_TEXT.has(tag)) {
        const re = new RegExp(`</${tag}\\s*>`, "i");
        const rest = src.slice(i);
        const e = rest.search(re);
        const textEnd = e < 0 ? src.length : i + e;
        if (textEnd > i) el.children.push({ type: "text", text: src.slice(i, textEnd), start: i, end: textEnd, raw: true });
        el.end = e < 0 ? src.length : textEnd + rest.slice(e).match(re)[0].length;
        i = el.end; continue;
      }
      stack.push(el); continue;
    }
    let j = src.indexOf("<", i + 1);
    if (j < 0) j = src.length;
    top().children.push({ type: "text", text: src.slice(i, j), start: i, end: j });
    i = j;
  }
  close(1, src.length);
  return root;
}

// ------------------------------------------------------------------------------------------------ HTML -> Markdown

class Unsupported extends Error {}
const no = (reason) => { throw new Unsupported(reason); };
const WS = /[ \t\n\r\f]+/g;
const attr = (el, name) => el.attrs.find(([k]) => k === name)?.[1];

/** The attributes of an element other than the allowed ones, ignoring WordPress's default block classes. */
function extraAttrs(el, allowed = []) {
  const extra = [];
  for (const [k, v] of el.attrs) {
    if (allowed.includes(k)) continue;
    if (k === "class" && v.split(/\s+/).filter(Boolean).every((c) => DEFAULT_CLASSES.has(c))) continue;
    extra.push(`${k}="${v.length > 40 ? v.slice(0, 40) + "..." : v}"`);
  }
  return extra;
}
function plain(el, allowed = []) {
  const extra = extraAttrs(el, allowed);
  if (extra.length) no(`<${el.tag}> has attributes the Markdown form cannot keep: ${extra.join(" ")}`);
}

const escText = (s) => s.replace(/[\\`*_[\]<{|]/g, (c) => "\\" + c);
const escUrl = (s) => { if (/[\s<>]/.test(s) || s === "") no(`a link or image address is empty or has spaces or angle brackets: ${JSON.stringify(s.slice(0, 60))}`); return s.replace(/[\\()]/g, (c) => "\\" + c); };
// A line that would start another block (heading, quote, list, rule) gets its first character escaped.
const escLineStart = (line) => line.replace(/^(\s*)([#>+=-]|\d+(?=[.)]))/, (all, sp, c) => /^\d/.test(c) ? `${sp}${c}\\` : `${sp}\\${c}`);

function inline(nodes, ctx = {}) {
  let out = "";
  for (const n of nodes) {
    if (n.type === "comment") no("a comment inside text");
    if (n.type === "text") { out += escText(decodeEntities(n.text).replace(WS, " ")); continue; }
    const t = n.tag;
    if (t === "strong" || t === "b" || t === "em" || t === "i") {
      plain(n);
      const inner = inline(n.children, ctx);
      const core = inner.trim();
      if (!core) no(`an empty <${t}>`);
      const mark = t === "strong" || t === "b" ? "**" : "_";
      if (ctx[mark]) no(`<${t}> nested inside the same mark`);
      const lead = inner.startsWith(" ") ? " " : "", trail = inner.endsWith(" ") ? " " : "";
      out += `${lead}${mark}${inline(n.children, { ...ctx, [mark]: true }).trim()}${mark}${trail}`;
    } else if (t === "code") {
      plain(n);
      if (n.children.some((c) => c.type !== "text")) no("<code> with markup inside");
      const text = decodeEntities(n.children.map((c) => c.text).join("")).replace(WS, " ");
      if (!text.trim() || text.includes("`") || text !== text.trim()) no("<code> that is empty, has a backtick or edge spaces");
      out += "`" + text + "`";
    } else if (t === "a") {
      plain(n, ["href"]);
      if (ctx.a) no("a link inside a link");
      const href = attr(n, "href");
      if (href == null) no("<a> without href");
      const text = inline(n.children, { ...ctx, a: true });
      if (!text.trim() || text !== text.trim()) no("a link with empty text or edge spaces");
      out += `[${text}](${escUrl(href)})`;
    } else if (t === "img") {
      plain(n, ["src", "alt"]);
      const src = attr(n, "src");
      if (src == null) no("<img> without src");
      out += `![${escText(attr(n, "alt") ?? "")}](${escUrl(src)})`;
    } else if (t === "br") {
      plain(n);
      if (ctx.oneLine) no("a line break where only one line is allowed");
      out += "\\\n";
    } else no(`<${t}> inside text`);
  }
  return out;
}

/** Inline Markdown with block-edge spaces trimmed (also around line breaks) and each line's start escaped. */
function inlineBlock(nodes, ctx) {
  const s = inline(nodes, ctx).split("\n").map((l) => l.replace(/^ +/, "").replace(/ +(\\?)$/, "$1")).map(escLineStart).join("\n").trim();
  if (!s) no("an empty block");
  return s;
}
const elems = (nodes) => nodes.filter((c) => !(c.type === "text" && !c.text.replace(WS, "")));

function listMd(el, indent) {
  plain(el);
  const items = elems(el.children);
  if (!items.length) no("an empty list");
  const lines = [];
  items.forEach((li, k) => {
    if (li.type !== "el" || li.tag !== "li") no(`<${el.tag}> holds something other than <li>`);
    plain(li);
    const kids = [...li.children];
    let nested = null;
    const lastEl = elems(kids).at(-1);
    if (lastEl?.type === "el" && (lastEl.tag === "ul" || lastEl.tag === "ol")) { nested = lastEl; kids.splice(kids.indexOf(lastEl)); }
    const marker = el.tag === "ol" ? `${k + 1}. ` : "- ";
    lines.push(indent + marker + inlineBlock(kids, { oneLine: true }));
    if (nested) lines.push(listMd(nested, indent + " ".repeat(marker.length)));
  });
  return lines.join("\n");
}

function blockMd(n) {
  if (n.type !== "el") no(n.type === "comment" ? "a comment" : "text outside a block");
  const t = n.tag;
  if (t === "p") {
    plain(n);
    const kids = elems(n.children);
    if (kids.length === 1 && kids[0].type === "el" && kids[0].tag === "img") no("a paragraph holding only an image");
    return inlineBlock(n.children);
  }
  if (/^h[1-6]$/.test(t)) {
    plain(n, ["id"]);
    const id = attr(n, "id");
    if (id != null && !/^[^\s{}]+$/.test(id)) no(`heading id ${JSON.stringify(id)} has spaces or braces`);
    return `${"#".repeat(Number(t[1]))} ${inlineBlock(n.children, { oneLine: true }).replace(/^\\(?=[#>+=-])/, "")}${id != null ? ` {#${id}}` : ""}`;
  }
  if (t === "ul" || t === "ol") return listMd(n, "");
  if (t === "blockquote") {
    plain(n);
    const kids = elems(n.children);
    if (!kids.length || kids.some((k) => k.type !== "el" || k.tag !== "p")) no("a block quote holding something other than paragraphs");
    return kids.map((p) => { plain(p); return inlineBlock(p.children).split("\n").map((l) => "> " + l).join("\n"); }).join("\n>\n");
  }
  if (t === "hr") { plain(n); return "---"; }
  if (t === "pre") {
    plain(n);
    const kids = elems(n.children);
    if (kids.length !== 1 || kids[0].tag !== "code" || n.children.length !== 1) no("a <pre> that is not exactly one <code>");
    plain(kids[0]);
    if (kids[0].children.some((c) => c.type !== "text")) no("a code block with markup inside");
    const text = decodeEntities(kids[0].children.map((c) => c.text).join("")).replace(/\n$/, "");
    const fence = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((x) => x[0].length + 1)));
    return `${fence}\n${text}\n${fence}`;
  }
  if (t === "figure") {
    plain(n);
    const kids = elems(n.children);
    if (kids.length !== 1 || kids[0].tag !== "img") no("a figure that is not exactly one image (a caption, a link around the image)");
    plain(kids[0], ["src", "alt"]);
    return inline(kids);
  }
  no(`<${t}> has no Markdown form`);
}

/**
 * Rendered WordPress HTML to Markdown. Returns { markdown, blocks, opaque, problems, roundTrip: { ok, differences } }:
 * opaque is the number of blocks kept as raw HTML, problems says why for each ({ block, tag, reason }), and the round
 * trip compares every block with markdownToHtml(markdown) after normalizing (see the top of this file).
 */
export function htmlToMarkdown(html) {
  const src = String(html ?? "");
  const root = parseHtml(src);
  const parts = [];
  const problems = [];
  for (const n of root.children) {
    if (n.type === "text" && !n.text.replace(WS, "")) continue;
    try { parts.push(blockMd(n)); }
    catch (e) {
      if (!(e instanceof Unsupported)) throw e;
      const raw = src.slice(n.start, n.end);
      if (raw.includes(RAW_CLOSE)) throw new Error(`the post's HTML contains ${RAW_CLOSE}, which the Markdown form uses as a marker`);
      problems.push({ block: parts.length, tag: n.type === "el" ? n.tag : n.type, reason: e.message });
      parts.push(`${RAW_OPEN}\n${raw}\n${RAW_CLOSE}`);
    }
  }
  const markdown = parts.length ? parts.join("\n\n") + "\n" : "";
  return { markdown, blocks: parts.length, opaque: problems.length, problems, roundTrip: roundTrip(src, markdown) };
}

/** Does this Markdown render back to the same blocks as this HTML? { ok, differences: [block indexes] }. */
export function roundTrip(html, markdown) {
  const a = blocksOf(html), b = blocksOf(markdownToHtml(markdown));
  const differences = [];
  for (let k = 0; k < Math.max(a.length, b.length); k++) if (JSON.stringify(a[k]) !== JSON.stringify(b[k])) differences.push(k);
  return { ok: differences.length === 0, differences };
}

// ------------------------------------------------------------------------------------------------ normalizing (comparison)

const INLINE = new Set(["strong", "b", "em", "i", "a", "code", "span", "sub", "sup", "mark", "s", "del", "u", "small", "abbr"]);

function norm(n, rawText = false) {
  if (n.type === "comment") return { c: n.text };
  if (n.type === "text") return rawText || n.raw ? { t: n.text } : { t: decodeEntities(n.text).replace(WS, " ") };
  const tag = n.tag === "b" ? "strong" : n.tag === "i" ? "em" : n.tag;
  const attrs = [];
  for (const [k, v] of n.attrs) {
    if (k === "class") { const keep = v.split(/\s+/).filter((c) => c && !DEFAULT_CLASSES.has(c)); if (keep.length) attrs.push([k, keep.join(" ")]); continue; }
    attrs.push([k, v]);
  }
  attrs.sort((x, y) => (x[0] < y[0] ? -1 : 1));
  const pre = rawText || tag === "pre";
  let kids = n.children.map((c) => norm(c, pre));
  if (!pre) kids = tidy(kids, !INLINE.has(tag));
  return { e: tag, a: attrs, k: kids };
}

// Merge texts, move edge spaces out of inline elements, collapse double spaces, drop blank text between blocks and
// spaces at block edges and around line breaks.
function tidy(kids, block) {
  const out = [];
  const push = (x) => { const last = out.at(-1); if (x.t != null && last?.t != null) last.t = (last.t + x.t).replace(/ {2,}/g, " "); else if (x.t == null || x.t) out.push(x.t != null ? { t: x.t.replace(/ {2,}/g, " ") } : x); };
  for (const k of kids) {
    if (k.e && INLINE.has(k.e) && k.k.length) {
      const first = k.k[0], last = k.k.at(-1);
      let lead = "", trail = "";
      if (first.t?.startsWith(" ")) { lead = " "; first.t = first.t.slice(1); }
      if (last.t?.endsWith(" ")) { trail = " "; last.t = last.t.slice(0, -1); }
      k.k = k.k.filter((x) => x.t !== "");
      if (lead) push({ t: lead });
      push(k);
      if (trail) push({ t: trail });
    } else push(k);
  }
  for (let i = 0; i < out.length; i++) {
    const x = out[i];
    if (x.t == null) continue;
    if (i === 0 || out[i - 1].e === "br" || (block && out[i - 1].e && !INLINE.has(out[i - 1].e) && out[i - 1].e !== "img")) x.t = x.t.replace(/^ /, "");
    if (i === out.length - 1 || out[i + 1].e === "br" || (block && out[i + 1].e && !INLINE.has(out[i + 1].e) && out[i + 1].e !== "img")) x.t = x.t.replace(/ $/, "");
  }
  return out.filter((x) => x.t == null || x.t !== "");
}

/** The top-level blocks of some HTML, normalized for comparison (whitespace-only text between blocks dropped). */
export function blocksOf(html) {
  return parseHtml(html).children.filter((n) => !(n.type === "text" && !n.text.replace(WS, ""))).map((n) => norm(n));
}

// ------------------------------------------------------------------------------------------------ Markdown -> HTML

const escHtml = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const escAttr = (s) => escHtml(s).replace(/"/g, "&quot;");
const PUNCT = /[!-\/:-@[-`{-~]/;

// Find the closing delimiter from i, skipping escapes, code spans and link or image addresses.
function findCloser(s, i, delim) {
  for (let j = i; j < s.length; j++) {
    if (s[j] === "\\") { j++; continue; }
    if (s[j] === "`") { const run = s.slice(j).match(/^`+/)[0]; const e = s.indexOf(run, j + run.length); if (e > 0) { j = e + run.length - 1; continue; } }
    if (s.startsWith("](", j)) { const e = urlEnd(s, j + 2); if (e > 0) { j = e; continue; } }
    if (s.startsWith(delim, j)) return j;
  }
  return -1;
}
// Index of the ")" ending an address that starts at i, or -1.
function urlEnd(s, i) {
  for (let j = i; j < s.length; j++) { if (s[j] === "\\") { j++; continue; } if (s[j] === ")") return j; if (/\s/.test(s[j])) return -1; }
  return -1;
}
// Index of the "]" matching the "[" just before i (nesting counted), or -1.
function bracketEnd(s, i) {
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    if (s[j] === "\\") { j++; continue; }
    if (s[j] === "[") depth++;
    else if (s[j] === "]") { if (!depth) return j; depth--; }
  }
  return -1;
}
const unescape = (s) => s.replace(/\\([!-\/:-@[-`{-~])/g, "$1");

/** Inline Markdown (the form htmlToMarkdown writes) to HTML. */
export function inlineHtml(s) {
  let out = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "\\" && s[i + 1] === "\n") { out += "<br />\n"; i++; continue; }
    if (c === "\\" && PUNCT.test(s[i + 1] || "")) { out += escHtml(s[i + 1]); i++; continue; }
    if (c === "`") {
      const run = s.slice(i).match(/^`+/)[0];
      const e = s.indexOf(run, i + run.length);
      if (e > 0) { out += `<code>${escHtml(s.slice(i + run.length, e))}</code>`; i = e + run.length - 1; continue; }
    }
    if (c === "!" && s[i + 1] === "[") {
      const e = bracketEnd(s, i + 2);
      if (e > 0 && s[e + 1] === "(") { const u = urlEnd(s, e + 2); if (u > 0) { out += `<img src="${escAttr(unescape(s.slice(e + 2, u)))}" alt="${escAttr(unescape(s.slice(i + 2, e)))}" />`; i = u; continue; } }
    }
    if (c === "[") {
      const e = bracketEnd(s, i + 1);
      if (e > 0 && s[e + 1] === "(") { const u = urlEnd(s, e + 2); if (u > 0) { out += `<a href="${escAttr(unescape(s.slice(e + 2, u)))}">${inlineHtml(s.slice(i + 1, e))}</a>`; i = u; continue; } }
    }
    if (s.startsWith("**", i)) {
      const e = findCloser(s, i + 2, "**");
      if (e > i + 2) { out += `<strong>${inlineHtml(s.slice(i + 2, e))}</strong>`; i = e + 1; continue; }
    }
    if (c === "_") {
      const e = findCloser(s, i + 1, "_");
      if (e > i + 1) { out += `<em>${inlineHtml(s.slice(i + 1, e))}</em>`; i = e; continue; }
    }
    out += escHtml(c);
  }
  return out;
}

const LIST_ITEM = /^( *)(-|\d+\.) (.*)$/;

function listHtml(lines, start) {
  const indent = lines[start].match(LIST_ITEM)[1].length;
  const ordered = lines[start].match(LIST_ITEM)[2] !== "-";
  const items = [];
  let i = start;
  while (i < lines.length) {
    const m = lines[i].match(LIST_ITEM);
    if (!m || m[1].length !== indent || (m[2] !== "-") === !ordered) break;
    let html = `<li>${inlineHtml(m[3])}`;
    i++;
    const nm = i < lines.length && lines[i].match(LIST_ITEM);
    if (nm && nm[1].length > indent) { const sub = listHtml(lines, i); html += sub.html; i = sub.next; }
    items.push(html + "</li>");
  }
  const tag = ordered ? "ol" : "ul";
  return { html: `<${tag}>\n${items.join("\n")}\n</${tag}>`, next: i };
}

/** Markdown (the form htmlToMarkdown writes, and plain hand edits in it) to HTML for WordPress. */
export function markdownToHtml(markdown) {
  const lines = String(markdown ?? "").replace(/\r\n/g, "\n").split("\n");
  const out = [];
  let i = 0;
  const isBlank = (l) => !l.trim();
  while (i < lines.length) {
    const line = lines[i];
    if (isBlank(line)) { i++; continue; }
    if (line === RAW_OPEN) {
      let j = i + 1;
      while (j < lines.length && lines[j] !== RAW_CLOSE) j++;
      out.push(lines.slice(i + 1, j).join("\n"));
      i = j + 1; continue;
    }
    const fence = line.match(/^(`{3,})\s*$/);
    if (fence) {
      let j = i + 1;
      while (j < lines.length && lines[j] !== fence[1]) j++;
      out.push(`<pre><code>${escHtml(lines.slice(i + 1, j).join("\n"))}</code></pre>`);
      i = j + 1; continue;
    }
    const h = line.match(/^(#{1,6}) (.*?)(?: \{#([^\s{}]+)\})?$/);
    if (h) { out.push(`<h${h[1].length}${h[3] ? ` id="${escAttr(h[3])}"` : ""}>${inlineHtml(h[2])}</h${h[1].length}>`); i++; continue; }
    if (/^---\s*$/.test(line)) { out.push("<hr />"); i++; continue; }
    const img = line.match(/^!\[((?:\\.|[^\]\\])*)\]\(((?:\\.|[^)\\\s])+)\)$/);
    if (img) { out.push(`<figure class="wp-block-image"><img src="${escAttr(unescape(img[2]))}" alt="${escAttr(unescape(img[1]))}" /></figure>`); i++; continue; }
    if (line.startsWith(">")) {
      const quoted = [];
      while (i < lines.length && lines[i].startsWith(">")) quoted.push(lines[i++].replace(/^> ?/, ""));
      const paras = quoted.join("\n").split(/\n\s*\n/).filter((p) => p.trim());
      out.push(`<blockquote>${paras.map((p) => `<p>${inlineHtml(p)}</p>`).join("")}</blockquote>`);
      continue;
    }
    if (LIST_ITEM.test(line) && !line.startsWith(" ")) { const l = listHtml(lines, i); out.push(l.html); i = l.next; continue; }
    const para = [];
    while (i < lines.length && !isBlank(lines[i]) && lines[i] !== RAW_OPEN) para.push(lines[i++]);
    // A line ending in an odd number of backslashes ends with a line break; other lines join with a space.
    const text = para.map((l, k) => (k === para.length - 1 ? l : /(?:^|[^\\])(?:\\\\)*\\$/.test(l) ? l + "\n" : l + " ")).join("");
    out.push(`<p>${inlineHtml(text)}</p>`);
  }
  return out.join("\n");
}
