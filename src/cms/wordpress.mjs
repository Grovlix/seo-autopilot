// WordPress REST API (wp-json, namespace wp/v2): a read-only public client, a post as a mirror file, and a writer.
//
// createWordPressClient is read only by construction: one request function that sends GET, with no credentials (no
// Authorization header, no cookies, a URL with a user name or password is refused).
// createWordPressWriter (end of this file) authenticates with an Application Password (HTTP Basic, from the caller; the
// header is built once and never logged) and refuses every non-GET unless it was created with writes === true, before
// anything is sent. It never retries: a write that fails or times out stops the caller, and a network failure on a
// write is marked uncertain (it may have landed).
//
// Politeness: one request at a time, at least delayMs (default 1000) between the end of one and the start of the next,
// a timeout per request, a cap on the response size, and no retries. Every failure is a WordPressError naming the HTTP
// status and the URL.
//
// Slugs: WordPress stores a non-Latin slug percent-encoded in lowercase ("%d8%a3%d9%81..."), and the REST API returns
// it that way. The slug is kept exactly as returned: never decoded, re-encoded or lowercased. A lookup by slug sends
// that string as the query value (URLSearchParams encodes "%" as "%25", WordPress decodes it back) and accepts only a
// post whose slug is the same string.

import { htmlToMarkdown, decodeEntities, parseHtml } from "./wp-html.mjs";
import { stringifyMirror } from "./mirror.mjs";

export class WordPressError extends Error {
  constructor(message, { status = 0, url = "", code = null } = {}) {
    super(message);
    this.status = status;
    this.url = url;
    this.code = code;
  }
}

const DEFAULTS = { delayMs: 1000, timeoutMs: 20000, maxBytes: 8 * 1024 * 1024, perPage: 100, maxPages: 50 };
// A floor on the delay so a settings file cannot turn the client into a fast crawler; tests pass their own sleep.
const MIN_DELAY_MS = 250;

/**
 * opts: { url (the wp-json root, e.g. https://example.com/blog/wp-json/), fetch, sleep, delayMs, timeoutMs, maxBytes,
 * perPage (1-100), maxPages, userAgent }. Returns { base, calls, index, listPosts, getPost, getPostBySlug, categories,
 * tags, media }.
 */
export function createWordPressClient({ url, fetch: f = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), delayMs = DEFAULTS.delayMs, timeoutMs = DEFAULTS.timeoutMs, maxBytes = DEFAULTS.maxBytes, perPage = DEFAULTS.perPage, maxPages = DEFAULTS.maxPages, userAgent = "seo-autopilot-cms-mirror (read-only)", minDelayMs = MIN_DELAY_MS } = {}) {
  if (!url) throw new Error("WordPress URL is missing (the wp-json root: pass --url, set \"url\" in the settings file, or WORDPRESS_URL)");
  let u;
  try { u = new URL(String(url)); } catch { throw new Error("WordPress URL is not a valid URL"); }
  if (u.username || u.password) throw new Error("WordPress URL must not contain a user name or password");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !local) throw new Error(`WordPress URL must use https (got ${u.protocol}//${u.host})`);
  if (u.search || u.hash) throw new Error("WordPress URL must be the wp-json root, without a query or fragment");
  const base = u.toString().replace(/\/*$/, "/");
  const delay = Math.max(Number(delayMs) || 0, minDelayMs);
  const pageSize = Math.min(100, Math.max(1, Math.trunc(Number(perPage)) || DEFAULTS.perPage));
  const calls = [];
  let last = 0;

  async function get(path, params = {}) {
    const target = new URL(path, base);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) target.searchParams.set(k, String(v));
    const href = target.toString();
    if (!href.startsWith(base)) throw new WordPressError(`refusing a request outside the WordPress API root: ${href}`, { url: href });
    if (last) { const wait = last + delay - Date.now(); if (wait > 0) await sleep(wait); }
    const shown = href.slice(u.origin.length);
    let res;
    try {
      res = await f(href, { method: "GET", headers: { accept: "application/json", "user-agent": userAgent }, redirect: "follow", signal: AbortSignal.timeout(Number(timeoutMs) || DEFAULTS.timeoutMs) });
    } catch (e) {
      last = Date.now();
      calls.push({ method: "GET", path: shown, status: 0 });
      const why = e?.name === "TimeoutError" || e?.name === "AbortError" ? `timed out after ${timeoutMs} ms` : `network error: ${e?.cause?.code || e?.message || e}`;
      throw new WordPressError(`WordPress GET ${href} failed: ${why}`, { url: href });
    }
    calls.push({ method: "GET", path: shown, status: res.status });
    let text;
    try { text = await readCapped(res, Number(maxBytes) || DEFAULTS.maxBytes); }
    finally { last = Date.now(); }
    if (text == null) throw new WordPressError(`WordPress GET ${href} failed: the response is larger than ${maxBytes} bytes`, { status: res.status, url: href });
    let json = null;
    try { json = JSON.parse(text); } catch { /* checked below */ }
    if (!res.ok) {
      const code = json?.code ?? null;
      throw new WordPressError(`WordPress GET ${href} failed: HTTP ${res.status}${code ? ` ${code}` : ""}${json?.message ? `: ${json.message}` : ""}`, { status: res.status, url: href, code });
    }
    if (json === null) throw new WordPressError(`WordPress GET ${href} failed: HTTP ${res.status} but the response is not JSON (content-type ${res.headers.get("content-type") || "none"}; a login or firewall page?)`, { status: res.status, url: href });
    return { json, headers: res.headers, status: res.status, url: href };
  }

  /** Every page of a collection endpoint (X-WP-TotalPages). Returns { items, total, totalPages, truncated }. */
  async function listAll(path, params = {}, { size = pageSize, pages = maxPages } = {}) {
    const items = [];
    let page = 1, totalPages = 1, total = null;
    for (;;) {
      // The first page is asked without "page", the form the API documents and caches.
      const r = await get(path, { per_page: size, ...params, ...(page > 1 ? { page } : {}) });
      if (!Array.isArray(r.json)) throw new WordPressError(`WordPress GET ${r.url} failed: expected a list`, { status: r.status, url: r.url });
      items.push(...r.json);
      totalPages = Number(r.headers.get("x-wp-totalpages")) || 1;
      total = r.headers.get("x-wp-total") != null ? Number(r.headers.get("x-wp-total")) : total;
      if (page >= totalPages || !r.json.length) break;
      if (page >= pages) return { items, total, totalPages, truncated: true };
      page++;
    }
    return { items, total, totalPages, truncated: false };
  }

  const embed = "wp:featuredmedia,wp:term";
  const postId = (id) => { const n = Number(id); if (!Number.isInteger(n) || n <= 0) throw new Error(`not a WordPress post id: ${JSON.stringify(id)}`); return n; };
  return {
    base, calls,
    /** The API index: site name, namespaces (wp/v2, yoast/v1...) and authentication methods. */
    index: async () => (await get("")).json,
    /** Published posts (the public API lists nothing else without a login). opts: { perPage, maxPages, fields }. */
    listPosts: ({ perPage: size, maxPages: pages, fields } = {}) =>
      listAll("wp/v2/posts", fields ? { _fields: fields } : { _embed: embed }, { size: size ? Math.min(100, Math.max(1, size)) : pageSize, pages: pages || maxPages }),
    /** One post by id. opts.embed: also embed its featured image and terms. */
    getPost: async (id, { embed: withEmbed = false } = {}) => (await get(`wp/v2/posts/${postId(id)}`, withEmbed ? { _embed: embed } : {})).json,
    /** The post with exactly this slug, or null. opts.embed as for getPost. */
    getPostBySlug: async (slug, { embed: withEmbed = false } = {}) => {
      if (typeof slug !== "string" || !slug) throw new Error("slug is missing");
      const r = await get("wp/v2/posts", { slug, ...(withEmbed ? { _embed: embed } : {}) });
      const hit = (Array.isArray(r.json) ? r.json : []).filter((p) => p.slug === slug);
      return hit[0] ?? null;
    },
    categories: () => listAll("wp/v2/categories", {}),
    tags: () => listAll("wp/v2/tags", {}),
    media: async (id) => (await get(`wp/v2/media/${postId(id)}`)).json,
  };
}

// Read a body as text, or null when it is larger than max bytes (stops reading at the cap).
async function readCapped(res, max) {
  const len = Number(res.headers.get("content-length"));
  if (len > max) { try { await res.body?.cancel(); } catch { /* ignore */ } return null; }
  if (!res.body?.getReader) { const t = await res.text(); return Buffer.byteLength(t) > max ? null : t; }
  const reader = res.body.getReader();
  const chunks = [];
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    n += value.byteLength;
    if (n > max) { try { await reader.cancel(); } catch { /* ignore */ } return null; }
    chunks.push(value);
  }
  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf8");
}

// ------------------------------------------------------------------------------------------------ post fields

/** Plain text of rendered HTML (title, excerpt): tags dropped, entities decoded, whitespace collapsed. */
export function textOf(html) {
  const parts = [];
  const walk = (n) => { for (const c of n.children || []) { if (c.type === "text") parts.push(c.raw ? "" : c.text); else if (c.type === "el") { if (!["script", "style"].includes(c.tag)) walk(c); parts.push(" "); } } };
  walk(parseHtml(String(html ?? "")));
  return decodeEntities(parts.join("")).replace(/\s+/g, " ").trim();
}

/** The Yoast SEO head fields of a post (yoast_head_json, present when Yoast SEO is active), or null. */
export function yoastOf(post) {
  const y = post?.yoast_head_json;
  if (!y || typeof y !== "object") return null;
  const robots = y.robots && typeof y.robots === "object" ? y.robots : {};
  const og = { title: y.og_title ?? null, description: y.og_description ?? null, url: y.og_url ?? null, type: y.og_type ?? null, locale: y.og_locale ?? null, siteName: y.og_site_name ?? null, image: Array.isArray(y.og_image) && y.og_image[0]?.url ? y.og_image[0].url : null };
  return { title: y.title ?? null, description: y.description ?? null, canonical: y.canonical ?? null, robots, noIndex: robots.index === "noindex", og, author: y.author ?? null, publishedTime: y.article_published_time ?? null, modifiedTime: y.article_modified_time ?? null };
}

/** The featured image of a post from its embedded media: { src, alt, id } or null (state says why when it is missing). */
export function featuredOf(post) {
  if (!post?.featured_media) return { image: null, state: "none" };
  const m = post._embedded?.["wp:featuredmedia"]?.[0];
  if (!m) return { image: null, state: "not-embedded" };
  if (m.code || !m.source_url) return { image: null, state: `unreadable (${m.code || "no source_url"})` };
  return { image: { id: m.id, src: m.source_url, alt: m.alt_text || null }, state: "ok" };
}

const gmt = (s) => (s ? (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`) : null);
const orNull = (v) => (v === undefined || v === null || v === "" ? null : v);

/**
 * A WordPress post (REST "view" shape) to a mirror file (front matter + Markdown body, the format of src/cms/mirror.mjs).
 * terms: { categories: Map(id -> slug), tags: Map(id -> slug) } (falls back to embedded terms). media: an image read
 * separately when it was not embedded. Returns { text, slug, meta, markdown, opaque, problems, roundTrip, featured }.
 *
 * Keys: id, slug (exactly as WordPress has it), title, excerpt (from the rendered excerpt: WordPress makes one from
 * the body when the post has none, and the public API does not say which), status, publishedAt (date_gmt, UTC),
 * seoTitle / seoDescription / seoImage / canonical / noIndex (the Yoast head as served, so seoTitle is the computed
 * title with the site name, not the per-post Yoast field), categories, tags (slugs), image, imageAlt (featured image),
 * byline (Yoast's author name), link (public URL), modifiedAt.
 */
export function postToMirror(post, { categories = new Map(), tags = new Map(), media = null } = {}) {
  const conv = htmlToMarkdown(post?.content?.rendered ?? "");
  const embeddedTerms = new Map((post?._embedded?.["wp:term"] || []).flat().filter(Boolean).map((t) => [t.id, t.slug]));
  const slugs = (ids, map) => (Array.isArray(ids) ? ids : []).map((id) => map.get(id) ?? embeddedTerms.get(id) ?? `#${id}`);
  const y = yoastOf(post);
  let featured = featuredOf(post);
  if (!featured.image && media?.source_url) featured = { image: { id: media.id, src: media.source_url, alt: media.alt_text || null }, state: "ok" };
  const meta = {
    id: String(post.id), slug: post.slug, title: textOf(post.title?.rendered), excerpt: orNull(textOf(post.excerpt?.rendered)),
    status: post.status ?? null, publishedAt: gmt(post.date_gmt),
    ...(y ? { seoTitle: orNull(y.title), seoDescription: orNull(y.description), seoImage: orNull(y.og.image), canonical: orNull(y.canonical), noIndex: y.noIndex } : {}),
    categories: slugs(post.categories, categories), tags: slugs(post.tags, tags),
    image: featured.image?.src ?? null, imageAlt: featured.image?.alt ?? null, byline: orNull(y?.author),
    link: post.link ?? null, modifiedAt: gmt(post.modified_gmt),
  };
  return { text: stringifyMirror(meta, conv.markdown), slug: post.slug, meta, markdown: conv.markdown, opaque: conv.opaque, problems: conv.problems, roundTrip: conv.roundTrip, featured: featured.state };
}

// ------------------------------------------------------------------------------------------------ write client
//
// The write half, used only by the WordPress write commands in src/cms/commands.mjs. Off unless the caller passes
// writes: true (the commands pass it only when the site's settings file says "writes": true): every request other than
// GET is refused before it is sent, with code "wordpress-writes-off". Auth: an Application Password (HTTP Basic, user name
// and password from the environment; never logged, never put in an error, never sent to another origin). https only
// (localhost for tests), no credentials in the URL, a timeout per request, no redirects (a redirect could turn a POST into
// a GET or send the Authorization header elsewhere), and NO automatic retry: a write that failed or timed out is reported,
// and the caller decides. A timeout on a write is "uncertain": WordPress may have applied it.

export const WRITES_OFF_CODE = "wordpress-writes-off";
const WRITE_DEFAULTS = { timeoutMs: 30000, delayMs: 500, maxMediaPages: 50 };

/**
 * opts: { url (the wp-json root), user, password, writes (true turns non-GET requests on), fetch, sleep, delayMs,
 * minDelayMs, timeoutMs, maxBytes, maxMediaPages, userAgent }. Returns { base, origin, calls, authenticated, writes, me,
 * post, postsBySlug, postsBySlugs, createPost, updatePost, revisions, termsBySlug, listMedia, mediaItem, uploadMedia, updateMedia, fetchFile }.
 */
export function createWordPressWriter({ url, user = null, password = null, writes = false, fetch: f = globalThis.fetch, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), delayMs = WRITE_DEFAULTS.delayMs, minDelayMs = MIN_DELAY_MS, timeoutMs = WRITE_DEFAULTS.timeoutMs, maxBytes = DEFAULTS.maxBytes, maxMediaPages = WRITE_DEFAULTS.maxMediaPages, userAgent = "seo-autopilot-cms-mirror" } = {}) {
  if (!url) throw new Error("WordPress URL is missing (the wp-json root: pass --url, set \"url\" in the settings file, or WORDPRESS_URL)");
  let u;
  try { u = new URL(String(url)); } catch { throw new Error("WordPress URL is not a valid URL"); }
  if (u.username || u.password) throw new Error("WordPress URL must not contain a user name or password");
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname);
  if (u.protocol !== "https:" && !local) throw new Error(`WordPress URL must use https (got ${u.protocol}//${u.host})`);
  if (u.search || u.hash) throw new Error("WordPress URL must be the wp-json root, without a query or fragment");
  if ((user && !password) || (!user && password)) throw new Error("give both the WordPress user name and the Application Password, or neither");
  if (user && /[:\r\n]/.test(String(user))) throw new Error("the WordPress user name must not contain \":\" or a line break");
  const base = u.toString().replace(/\/*$/, "/");
  const delay = Math.max(Number(delayMs) || 0, minDelayMs);
  // Built once and kept in this closure only: never in calls, reports or errors.
  const auth = user ? `Basic ${Buffer.from(`${user}:${String(password).replace(/\s+/g, "")}`).toString("base64")}` : null;
  const calls = [];
  let last = 0;

  async function request(method, path, { params = {}, json, form, accept = "application/json" } = {}) {
    const target = new URL(path, base);
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) target.searchParams.set(k, String(v));
    const href = target.toString();
    if (!href.startsWith(base)) throw new WordPressError(`refusing a request outside the WordPress API root: ${href}`, { url: href });
    const shown = href.slice(u.origin.length);
    if (method !== "GET" && writes !== true) throw new WordPressError(`refusing ${method} ${shown}: WordPress writes are off`, { url: href, code: WRITES_OFF_CODE });
    if (last) { const wait = last + delay - Date.now(); if (wait > 0) await sleep(wait); }
    const headers = { accept, "user-agent": userAgent };
    if (auth) headers.authorization = auth;
    let body;
    if (json !== undefined) { headers["content-type"] = "application/json"; body = JSON.stringify(json); }
    else if (form !== undefined) body = form;
    let res;
    try {
      res = await f(href, { method, headers, body, redirect: "manual", signal: AbortSignal.timeout(Number(timeoutMs) || WRITE_DEFAULTS.timeoutMs) });
    } catch (e) {
      last = Date.now();
      calls.push({ method, path: shown, status: 0 });
      const timedOut = e?.name === "TimeoutError" || e?.name === "AbortError";
      const err = new WordPressError(`WordPress ${method} ${shown} failed: ${timedOut ? `timed out after ${timeoutMs} ms` : `network error: ${e?.cause?.code || e?.message || e}`}${method !== "GET" ? " (the write may or may not have been applied; it was not retried)" : ""}`, { url: href });
      err.uncertain = method !== "GET";
      throw err;
    }
    calls.push({ method, path: shown, status: res.status });
    let text;
    try { text = await readCapped(res, Number(maxBytes) || DEFAULTS.maxBytes); }
    finally { last = Date.now(); }
    if (res.status >= 300 && res.status < 400) throw new WordPressError(`WordPress ${method} ${shown} failed: HTTP ${res.status} redirect to ${res.headers.get("location") || "?"} (not followed)`, { status: res.status, url: href });
    if (text == null) throw new WordPressError(`WordPress ${method} ${shown} failed: the response is larger than ${maxBytes} bytes`, { status: res.status, url: href });
    let parsed = null;
    try { parsed = JSON.parse(text); } catch { /* checked below */ }
    if (!res.ok) {
      const code = parsed?.code ?? null;
      throw new WordPressError(`WordPress ${method} ${shown} failed: HTTP ${res.status}${code ? ` ${code}` : ""}${parsed?.message ? `: ${String(parsed.message).slice(0, 300)}` : ""}`, { status: res.status, url: href, code });
    }
    if (parsed === null) throw new WordPressError(`WordPress ${method} ${shown} failed: HTTP ${res.status} but the response is not JSON (a login or firewall page?)`, { status: res.status, url: href });
    return { json: parsed, headers: res.headers };
  }

  const id = (v) => { const n = Number(v); if (!Number.isInteger(n) || n <= 0) throw new Error(`not a WordPress id: ${JSON.stringify(v)}`); return n; };
  const EDIT = { context: "edit" };
  return {
    base, origin: u.origin, calls, authenticated: !!auth, writes: writes === true,
    /** The user the Application Password belongs to (context edit: roles and capabilities). */
    me: async () => (await request("GET", "wp/v2/users/me", { params: EDIT })).json,
    /** One post in context edit (raw title, excerpt and content), or null on 404. */
    post: async (postId) => {
      try { return (await request("GET", `wp/v2/posts/${id(postId)}`, { params: EDIT })).json; }
      catch (e) { if (e.status === 404) return null; throw e; }
    },
    /** Every post with exactly this slug in any status the user may see (publish, future, draft, pending, private). */
    postsBySlug: async (slug) => {
      if (typeof slug !== "string" || !slug) throw new Error("slug is missing");
      const r = await request("GET", "wp/v2/posts", { params: { slug, status: "publish,future,draft,pending,private", per_page: 100, ...EDIT } });
      return (Array.isArray(r.json) ? r.json : []).filter((p) => p.slug === slug);
    },
    /** Every post whose slug is one of these (one request; the REST slug filter takes a list), in any status the user may see. */
    postsBySlugs: async (slugs) => {
      if (!Array.isArray(slugs) || !slugs.length || slugs.some((x) => typeof x !== "string" || !x || x.includes(","))) throw new Error("slugs are missing");
      const r = await request("GET", "wp/v2/posts", { params: { slug: slugs.join(","), status: "publish,future,draft,pending,private", per_page: 100, ...EDIT } });
      return (Array.isArray(r.json) ? r.json : []).filter((p) => slugs.includes(p.slug));
    },
    createPost: async (fields) => (await request("POST", "wp/v2/posts", { json: fields })).json,
    updatePost: async (postId, fields) => (await request("POST", `wp/v2/posts/${id(postId)}`, { json: fields })).json,
    /** The post's stored revisions, newest first: [{ id, date_gmt, modified_gmt, author }]. */
    revisions: async (postId) => (await request("GET", `wp/v2/posts/${id(postId)}/revisions`, { params: { per_page: 100, _fields: "id,date_gmt,modified_gmt,author,parent", ...EDIT } })).json,
    /** Existing terms of a taxonomy (categories, tags) with these slugs: [{ id, slug }]. Never creates one. */
    termsBySlug: async (taxonomy, slugs) => {
      if (!["categories", "tags"].includes(taxonomy)) throw new Error(`unknown taxonomy ${taxonomy}`);
      if (!slugs.length) return [];
      const r = await request("GET", `wp/v2/${taxonomy}`, { params: { slug: slugs.join(","), per_page: 100, _fields: "id,slug,name" } });
      return Array.isArray(r.json) ? r.json : [];
    },
    /** Every image in the media library (context edit, paged). Throws when there are more than maxMediaPages pages. */
    listMedia: async () => {
      const items = [];
      for (let page = 1; ; page++) {
        const r = await request("GET", "wp/v2/media", { params: { per_page: 100, media_type: "image", _fields: "id,slug,source_url,date_gmt,alt_text,mime_type", ...(page > 1 ? { page } : {}), ...EDIT } });
        if (!Array.isArray(r.json)) throw new WordPressError("WordPress media list is not a list", {});
        items.push(...r.json);
        const total = Number(r.headers.get("x-wp-totalpages")) || 1;
        if (page >= total || !r.json.length) return items;
        if (page >= maxMediaPages) throw new WordPressError(`the media library has more than ${maxMediaPages} pages; refusing to guess whether an image is already there`, {});
      }
    },
    mediaItem: async (mediaId) => (await request("GET", `wp/v2/media/${id(mediaId)}`, { params: { _fields: "id,slug,source_url,alt_text,mime_type", ...EDIT } })).json,
    /** Upload one file (multipart: file, slug, title, alt_text). */
    uploadMedia: async ({ filename, type, bytes, slug, title, altText }) => {
      const form = new FormData();
      form.set("file", new Blob([bytes], { type }), filename);
      if (slug) form.set("slug", slug);
      if (title) form.set("title", title);
      if (altText) form.set("alt_text", altText);
      return (await request("POST", "wp/v2/media", { form })).json;
    },
    updateMedia: async (mediaId, fields) => (await request("POST", `wp/v2/media/${id(mediaId)}`, { json: fields })).json,
    /** The bytes behind a URL on the site's own origin (an uploaded file, read back). No Authorization header is sent. */
    async fetchFile(fileUrl) {
      let t;
      try { t = new URL(fileUrl, base); } catch { throw new Error(`media URL ${String(fileUrl).slice(0, 80)} is not a URL`); }
      if (t.origin !== u.origin) throw new Error(`media URL ${t.origin} is not on the site's origin ${u.origin}`);
      if (last) { const wait = last + delay - Date.now(); if (wait > 0) await sleep(wait); }
      let res;
      try { res = await f(t.toString(), { method: "GET", headers: { "user-agent": userAgent }, redirect: "manual", signal: AbortSignal.timeout(Number(timeoutMs) || WRITE_DEFAULTS.timeoutMs) }); }
      finally { last = Date.now(); }
      calls.push({ method: "GET", path: t.pathname, status: res.status });
      return { status: res.status, type: res.headers.get("content-type") || "", bytes: Buffer.from(await res.arrayBuffer()) };
    },
  };
}
