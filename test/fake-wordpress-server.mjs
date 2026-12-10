// A small stateful WordPress REST server (node:http) for the write tests: posts, media, terms, revisions and users, with
// the WordPress rules the mirror depends on. It runs on 127.0.0.1 under /blog/wp-json/ (a WordPress in a sub-folder).
//
// WordPress rules it copies:
// - Basic auth with an Application Password; a wrong one is 401 "incorrect_password".
// - The requesting user sees published posts and its own drafts; other users' drafts are hidden (an Author's view).
// - A draft keeps the slug it was given, without uniqueness (wp_unique_post_slug skips drafts); at publish the slug is
//   made unique against every other post of the type, drafts included, by adding "-2", "-3".
// - Attachment slugs are unique: the same slug again gets "-2".
// - Every save of a post stores a revision.
// - context=edit gives raw and rendered title, excerpt and content; rendered content runs a filter (like wpautop).
// - Terms are read by slug, never created by these routes (a POST to a term route is 405 here, and logged).
//
// Faults for the tests: faults: [{ method, path: RegExp, status, code, times, hang }] answer matching requests with an
// error (or never answer: hang) instead of running them. kses: a function applied to stored content (a filter that
// strips markup the user may not post). Every request is logged: { method, path, auth }.
import { createServer } from "node:http";
import { createHash } from "node:crypto";

const json = (res, status, body, headers = {}) => { res.writeHead(status, { "content-type": "application/json; charset=UTF-8", ...headers }); res.end(JSON.stringify(body)); };
const esc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function startFakeWordPress({ user = "mirror-bot", password = "abcd efgh ijkl mnop qrst uvwx", userId = 7, roles = ["author"], capabilities = { publish_posts: true, upload_files: true, edit_posts: true }, kses = null, render = (html) => html, publishAs = "publish" } = {}) {
  const state = { posts: new Map(), media: new Map(), files: new Map(), revisions: new Map(), terms: { categories: [{ id: 1, slug: "uncategorized" }, { id: 4, slug: "guides" }], tags: [{ id: 9, slug: "salla" }] }, nextId: 200, log: [], faults: [], kses, render, userId };
  const goodAuth = `Basic ${Buffer.from(`${user}:${password.replace(/\s+/g, "")}`).toString("base64")}`;
  let origin = "";
  const now = () => new Date(Date.UTC(2026, 11, 10, 8, 0, state.nextId % 60)).toISOString().slice(0, 19);

  const visible = (p) => p.status === "publish" || p.author === state.userId;
  const view = (p) => ({
    id: p.id, slug: p.slug, status: p.status, author: p.author, featured_media: p.featured_media || 0, date_gmt: p.date_gmt, modified_gmt: p.modified_gmt,
    link: p.status === "publish" ? `${origin}/blog/${p.slug}/` : `${origin}/blog/?p=${p.id}`,
    title: { raw: p.title, rendered: esc(p.title) },
    excerpt: { raw: p.excerpt, rendered: p.excerpt ? `<p>${esc(p.excerpt)}</p>\n` : "" },
    content: { raw: p.content, rendered: state.render(p.content) },
    categories: p.categories, tags: p.tags, meta: p.meta,
  });
  const mediaView = (m) => ({ id: m.id, slug: m.slug, source_url: m.url, date_gmt: m.date_gmt, alt_text: m.alt_text, mime_type: m.type });
  const uniqueSlug = (slug, self, among) => {
    const taken = (s) => among.some((p) => p.id !== self && p.slug === s);
    if (!taken(slug)) return slug;
    for (let n = 2; ; n++) if (!taken(`${slug}-${n}`)) return `${slug}-${n}`;
  };
  const save = (p) => {
    p.modified_gmt = now();
    if (p.status === "publish" || p.status === "future") { // wp_unique_post_slug skips drafts and pending posts only
      p.slug = uniqueSlug(p.slug, p.id, [...state.posts.values()]);
      if (!p.date_gmt) p.date_gmt = now();
    }
    state.posts.set(p.id, p);
    if (!state.revisions.has(p.id)) state.revisions.set(p.id, []);
    state.revisions.get(p.id).unshift({ id: state.nextId++, parent: p.id, author: p.author, date_gmt: p.modified_gmt, modified_gmt: p.modified_gmt });
  };
  const apply = (p, b) => {
    for (const k of ["title", "excerpt", "slug", "status", "featured_media"]) if (b[k] !== undefined) p[k] = b[k];
    if (b.status === "publish") p.status = publishAs; // publishAs "future": WordPress schedules a publish whose post date is ahead
    if (b.content !== undefined) p.content = state.kses ? state.kses(String(b.content)) : String(b.content);
    for (const k of ["categories", "tags"]) if (b[k] !== undefined) {
      if (!Array.isArray(b[k]) || b[k].some((id) => !state.terms[k].some((t) => t.id === id))) return `rest_invalid_param ${k}`;
      p[k] = b[k];
    }
    if (b.meta !== undefined) {
      const bad = Object.keys(b.meta).filter((k) => !(k in p.meta));
      if (bad.length) return `rest_invalid_param meta`;
      Object.assign(p.meta, b.meta);
    }
    return null;
  };

  const server = createServer(async (req, res) => {
    const u = new URL(req.url, "http://x");
    const path = u.pathname;
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks);
    state.log.push({ method: req.method, path: path + u.search, auth: !!req.headers.authorization });
    const fault = state.faults.find((f) => (!f.method || f.method === req.method) && f.path.test(path) && (f.times == null || f.times > 0));
    if (fault) {
      if (fault.times != null) fault.times--;
      if (fault.hang) return; // never answers: the client's timeout fires
      return json(res, fault.status, { code: fault.code || "fault", message: `fault ${fault.status}`, data: { status: fault.status } });
    }
    // Uploaded files (no auth needed).
    if (path.startsWith("/blog/wp-content/uploads/")) {
      const f = state.files.get(path);
      if (!f) return json(res, 404, { code: "not_found" });
      res.writeHead(200, { "content-type": f.type }); return res.end(f.bytes);
    }
    if (!path.startsWith("/blog/wp-json/")) return json(res, 404, { code: "rest_no_route" });
    if (req.headers.authorization !== goodAuth) return json(res, 401, { code: req.headers.authorization ? "incorrect_password" : "rest_not_logged_in", message: "not allowed", data: { status: 401 } });
    const route = path.slice("/blog/wp-json/".length).replace(/\/$/, "");
    const body = () => { try { return JSON.parse(raw.toString("utf8")); } catch { return {}; } };
    let m;
    if (route === "wp/v2/users/me" && req.method === "GET") return json(res, 200, { id: state.userId, slug: user, roles, capabilities });
    if (route === "wp/v2/posts" && req.method === "GET") {
      const slugs = (u.searchParams.get("slug") || "").split(",").filter(Boolean); const statuses = (u.searchParams.get("status") || "publish").split(",");
      return json(res, 200, [...state.posts.values()].filter((p) => (!slugs.length || slugs.includes(p.slug)) && statuses.includes(p.status) && visible(p)).map(view));
    }
    if (route === "wp/v2/posts" && req.method === "POST") {
      const b = body();
      if (!capabilities.edit_posts) return json(res, 403, { code: "rest_cannot_create", data: { status: 403 } });
      if (b.status === "publish" && !capabilities.publish_posts) return json(res, 403, { code: "rest_cannot_publish", data: { status: 403 } });
      const p = { id: state.nextId++, author: state.userId, title: "", excerpt: "", content: "", slug: "", status: "draft", featured_media: 0, categories: [1], tags: [], meta: { footnotes: "" }, date_gmt: null };
      const bad = apply(p, b);
      if (bad) return json(res, 400, { code: "rest_invalid_param", message: bad, data: { status: 400 } });
      save(p);
      return json(res, 201, view(p));
    }
    if ((m = /^wp\/v2\/posts\/(\d+)$/.exec(route))) {
      const p = state.posts.get(Number(m[1]));
      if (!p || !visible(p)) return json(res, 404, { code: "rest_post_invalid_id", data: { status: 404 } });
      if (req.method === "GET") return json(res, 200, view(p));
      if (req.method === "POST") {
        if (p.author !== state.userId) return json(res, 403, { code: "rest_cannot_edit", data: { status: 403 } });
        const b = body();
        const bad = apply(p, b);
        if (bad) return json(res, 400, { code: "rest_invalid_param", message: bad, data: { status: 400 } });
        save(p);
        return json(res, 200, view(p));
      }
      return json(res, 405, { code: "rest_no_route" });
    }
    if ((m = /^wp\/v2\/posts\/(\d+)\/revisions$/.exec(route)) && req.method === "GET") {
      const p = state.posts.get(Number(m[1]));
      if (!p || !visible(p)) return json(res, 404, { code: "rest_post_invalid_id", data: { status: 404 } });
      return json(res, 200, state.revisions.get(p.id) || []);
    }
    if ((m = /^wp\/v2\/(categories|tags)$/.exec(route))) {
      if (req.method !== "GET") return json(res, 405, { code: "rest_no_route" });
      const want = (u.searchParams.get("slug") || "").split(",").filter(Boolean);
      return json(res, 200, state.terms[m[1]].filter((t) => !want.length || want.includes(t.slug)));
    }
    if (route === "wp/v2/media" && req.method === "GET") {
      const per = Number(u.searchParams.get("per_page") || 10), page = Number(u.searchParams.get("page") || 1);
      const all = [...state.media.values()].sort((a, b) => b.id - a.id);
      return json(res, 200, all.slice((page - 1) * per, page * per).map(mediaView), { "x-wp-total": String(all.length), "x-wp-totalpages": String(Math.max(1, Math.ceil(all.length / per))) });
    }
    if (route === "wp/v2/media" && req.method === "POST") {
      if (!capabilities.upload_files) return json(res, 403, { code: "rest_cannot_create", data: { status: 403 } });
      const form = await new Response(raw, { headers: { "content-type": req.headers["content-type"] || "" } }).formData();
      const file = form.get("file");
      if (!file) return json(res, 400, { code: "rest_upload_no_data", data: { status: 400 } });
      const bytes = Buffer.from(await file.arrayBuffer());
      let name = file.name, n = 1;
      while ([...state.files.keys()].some((k) => k.endsWith(`/${name}`))) name = file.name.replace(/(\.[^.]+)$/, `-${n++}$1`);
      const url = `/blog/wp-content/uploads/2026/12/${name}`;
      state.files.set(url, { bytes, type: file.type });
      const id = state.nextId++;
      const slug = uniqueSlug(String(form.get("slug") || name.replace(/\.[^.]+$/, "")), id, [...state.media.values()]);
      const item = { id, slug, url: `${origin}${url}`, date_gmt: now(), alt_text: String(form.get("alt_text") || ""), type: file.type, sha1: createHash("sha1").update(bytes).digest("hex") };
      state.media.set(id, item);
      return json(res, 201, mediaView(item));
    }
    if ((m = /^wp\/v2\/media\/(\d+)$/.exec(route))) {
      const item = state.media.get(Number(m[1]));
      if (!item) return json(res, 404, { code: "rest_post_invalid_id", data: { status: 404 } });
      if (req.method === "GET") return json(res, 200, mediaView(item));
      if (req.method === "POST") { const b = body(); if (b.alt_text !== undefined) item.alt_text = String(b.alt_text); return json(res, 200, mediaView(item)); }
    }
    return json(res, 404, { code: "rest_no_route", message: `${req.method} ${route}`, data: { status: 404 } });
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  origin = `http://127.0.0.1:${server.address().port}`;
  return {
    state, origin, url: `${origin}/blog/wp-json/`, user, password,
    /** A post owned by someone else (or by the mirror's user with author: userId). */
    addPost(p) { const id = p.id ?? state.nextId++; const post = { author: 1, title: "", excerpt: "", content: "", status: "publish", featured_media: 0, categories: [1], tags: [], meta: { footnotes: "" }, date_gmt: "2025-11-01T10:00:00", ...p, id }; state.posts.set(id, post); return post; },
    writes: () => state.log.filter((l) => l.method !== "GET"),
    close: () => new Promise((r) => { server.closeAllConnections?.(); server.close(r); }),
  };
}
