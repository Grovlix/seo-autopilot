// WordPress read-only adapter (src/cms/wordpress.mjs and its wiring in src/cms/commands.mjs), offline, against recorded
// public REST responses (test/fixtures/wordpress/recorded.json).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { createWordPressClient, postToMirror, yoastOf, textOf, WordPressError } from "../src/cms/wordpress.mjs";
import { cms, cmsTypeOf, WORDPRESS_WRITES_OFF } from "../src/cms/commands.mjs";
import { parseMirror, validateFile } from "../src/cms/mirror.mjs";
import { markdownToHtml, blocksOf } from "../src/cms/wp-html.mjs";
import { fakeWordPress, wpDeps, API, RECORDED } from "./fixtures/fake-wordpress.mjs";

const ARABIC_SLUG = "sallaapps-blog-%d8%a3%d9%81%d8%b6%d9%84-4-%d8%aa%d8%b7%d8%a8%d9%8a%d9%82%d8%a7%d8%aa-%d8%b1%d8%b3%d8%a7%d8%a6%d9%84-%d9%86%d8%b5%d9%8a%d8%a9-sms-%d9%84%d9%85%d8%aa%d8%a7%d8%ac%d8%b1-%d8%b3%d9%84%d8%a9";
const LIST_KEY = "/blog/wp-json/wp/v2/posts?per_page=100&_embed=wp:featuredmedia,wp:term";
const client = (f, o = {}) => createWordPressClient({ url: API, fetch: f.fetch, sleep: async () => {}, minDelayMs: 0, ...o });
const tmp = () => { const d = mkdtempSync(join(tmpdir(), "cms-wp-")); execFileSync("git", ["init", "-q"], { cwd: d }); return d; };

async function run(args, deps) {
  const flags = {}; const positional = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--")) { const k = a.slice(2); if (args[i + 1] !== undefined && !args[i + 1].startsWith("--")) flags[k] = args[++i]; else flags[k] = true; }
    else positional.push(a);
  }
  const saved = console.log;
  const lines = [];
  console.log = (s) => lines.push(String(s));
  try { const code = await cms({ flags, positional }, deps); return { code, report: JSON.parse(lines.join("\n")) }; }
  finally { console.log = saved; }
}

// ------------------------------------------------------------------------------------------------ client

test("client: lists posts with pagination from X-WP-TotalPages", async () => {
  const f = fakeWordPress();
  const r = await client(f).listPosts({ perPage: 2, fields: "id,slug" });
  assert.deepEqual(r.items.map((p) => p.id), [135, 133, 64, 53, 11]);
  assert.equal(r.total, 5);
  assert.equal(r.totalPages, 3);
  assert.equal(r.truncated, false);
  assert.equal(f.log.length, 3);
  // The first page is asked without "page"; later pages carry it.
  assert.ok(!new URL(f.log[0].url).searchParams.has("page"));
  assert.deepEqual(f.log.slice(1).map((l) => new URL(l.url).searchParams.get("page")), ["2", "3"]);
});

test("client: maxPages stops early and says the list is truncated", async () => {
  const r = await client(fakeWordPress()).listPosts({ perPage: 2, fields: "id,slug", maxPages: 2 });
  assert.equal(r.items.length, 4);
  assert.equal(r.truncated, true);
});

test("client: per_page is capped at 100", async () => {
  const f = fakeWordPress();
  await client(f, { perPage: 500 }).listPosts();
  assert.equal(new URL(f.log[0].url).searchParams.get("per_page"), "100");
});

test("client: only GET, no credentials, polite delay between requests", async () => {
  const f = fakeWordPress();
  const slept = [];
  const api = createWordPressClient({ url: API, fetch: f.fetch, sleep: async (ms) => { slept.push(ms); } });
  await api.index();
  await api.categories();
  await api.tags();
  assert.ok(f.log.every((l) => l.method === "GET"));
  assert.ok(f.log.every((l) => !Object.keys(l.headers).some((h) => /authorization|cookie/i.test(h))));
  assert.equal(slept.length, 2);
  assert.ok(slept.every((ms) => ms > 900 && ms <= 1000), JSON.stringify(slept));
  // A settings value below the floor is raised to it.
  const fast = createWordPressClient({ url: API, fetch: fakeWordPress().fetch, sleep: async (ms) => { slept.push(ms); }, delayMs: 1 });
  slept.length = 0;
  await fast.index(); await fast.index();
  assert.ok(slept[0] > 200 && slept[0] <= 250);
});

test("client: refuses credentials in the URL, plain http and a query in the root", () => {
  assert.throws(() => createWordPressClient({ url: "https://user:pass@example.com/wp-json/" }), /user name or password/);
  assert.throws(() => createWordPressClient({ url: "http://example.com/wp-json/" }), /https/);
  assert.throws(() => createWordPressClient({ url: "https://example.com/wp-json/?rest_route=x" }), /query/);
  assert.throws(() => createWordPressClient({}), /URL is missing/);
  assert.doesNotThrow(() => createWordPressClient({ url: "http://localhost:8080/wp-json" }));
});

test("client: get one post by id and by an Arabic percent-encoded slug, exactly", async () => {
  const f = fakeWordPress();
  const api = client(f);
  const byId = await api.getPost(133);
  assert.equal(byId.slug, ARABIC_SLUG);
  const bySlug = await api.getPostBySlug(ARABIC_SLUG);
  assert.equal(bySlug.id, 133);
  assert.equal(bySlug.slug, ARABIC_SLUG); // not decoded, not re-encoded, not upper-cased
  // The slug went out as the stored string: "%" sent as "%25", so WordPress reads back exactly the same characters.
  const sent = new URL(f.log[1].url);
  assert.equal(sent.searchParams.get("slug"), ARABIC_SLUG);
  assert.ok(f.log[1].url.includes("slug=sallaapps-blog-%25d8%25a3"));
  await assert.rejects(api.getPost("1; DROP"), /not a WordPress post id/);
});

test("client: a slug lookup that returns another slug is not accepted", async () => {
  const other = { ...RECORDED.responses[`/blog/wp-json/wp/v2/posts?slug=${ARABIC_SLUG.replace(/%/g, "%25")}`] };
  const f = fakeWordPress({ override: { "/blog/wp-json/wp/v2/posts?slug=SALLAAPPS": other } });
  assert.equal(await client(f).getPostBySlug("SALLAAPPS"), null);
});

test("client: errors name the HTTP status and URL; no retry", async () => {
  const f = fakeWordPress();
  const api = client(f);
  await assert.rejects(api.getPost(999999), (e) => e instanceof WordPressError && e.status === 404 && e.code === "rest_post_invalid_id" && e.message.includes("/wp/v2/posts/999999") && e.message.includes("HTTP 404"));
  assert.equal(f.log.length, 1);
  // A login or firewall page (HTML with 200) is an error, not data.
  const html = fakeWordPress({ override: { "/blog/wp-json/": { status: 200, headers: { "content-type": "text/html" }, raw: "<html>Sign in</html>" } } });
  await assert.rejects(client(html).index(), /not JSON \(content-type text\/html/);
  // Network failure and timeout.
  const down = fakeWordPress({ override: { "/blog/wp-json/": { throws: Object.assign(new Error("x"), { cause: { code: "ECONNREFUSED" } }) } } });
  await assert.rejects(client(down).index(), /network error: ECONNREFUSED/);
  const slow = fakeWordPress({ override: { "/blog/wp-json/": { throws: Object.assign(new Error("t"), { name: "TimeoutError" }) } } });
  await assert.rejects(client(slow, { timeoutMs: 5 }).index(), /timed out after 5 ms/);
});

test("client: a response over the size cap is refused", async () => {
  await assert.rejects(client(fakeWordPress(), { maxBytes: 1000 }).listPosts(), /larger than 1000 bytes/);
});

// ------------------------------------------------------------------------------------------------ fields

test("Yoast head fields are read when present", () => {
  const post = RECORDED.responses[LIST_KEY].body[0];
  const y = yoastOf(post);
  assert.equal(y.canonical, post.link);
  assert.ok(y.title.length > 10);
  assert.equal(y.noIndex, false);
  assert.match(y.og.image, /^https:\/\/.+\.png$/);
  assert.equal(y.og.type, "article");
  assert.equal(yoastOf({}), null);
  assert.equal(yoastOf({ yoast_head_json: { robots: { index: "noindex" } } }).noIndex, true);
});

test("a post becomes a mirror file: slug kept exactly, featured image, terms, Yoast SEO keys", () => {
  const list = RECORDED.responses[LIST_KEY].body;
  const cats = new Map(RECORDED.responses["/blog/wp-json/wp/v2/categories?per_page=100"].body.map((t) => [t.id, t.slug]));
  const tags = new Map(RECORDED.responses["/blog/wp-json/wp/v2/tags?per_page=100"].body.map((t) => [t.id, t.slug]));
  const p133 = list.find((p) => p.id === 133);
  const m = postToMirror(p133, { categories: cats, tags });
  const parsed = parseMirror(m.text);
  assert.deepEqual(parsed.errors, []);
  assert.equal(parsed.meta.id, "133");
  assert.equal(parsed.meta.slug, ARABIC_SLUG);
  assert.equal(parsed.meta.title, textOf(p133.title.rendered));
  assert.equal(parsed.meta.status, "publish");
  assert.match(parsed.meta.publishedAt, /Z$/);
  assert.equal(parsed.meta.canonical, p133.yoast_head_json.canonical);
  assert.equal(parsed.meta.noIndex, false);
  assert.deepEqual(parsed.meta.categories, ["uncategorized"]);
  assert.equal(parsed.meta.image, null);
  // The file passes the mirror's own checks under its slug's file name (an existing post may keep a non-Latin slug).
  const v = validateFile(parsed, { file: `${ARABIC_SLUG}.md` });
  assert.deepEqual(v.errors, []);
  // The body renders back to the same blocks.
  assert.deepEqual(blocksOf(markdownToHtml(parsed.body)), blocksOf(p133.content.rendered));

  const p135 = postToMirror(list.find((p) => p.id === 135), { categories: cats, tags });
  assert.match(p135.meta.image, /^https:\/\/.+cover\.png$/);
  assert.ok(p135.meta.imageAlt.length > 5);
  assert.equal(p135.featured, "ok");
  const p64 = postToMirror(list.find((p) => p.id === 64), { categories: cats, tags });
  assert.ok(p64.meta.slug.startsWith("%f0%9f%9a%80-")); // emoji slug, unchanged
  assert.ok(p64.meta.tags.length === 5 && p64.meta.tags.every((t) => !t.startsWith("#")));
});

test("textOf decodes entities and drops tags", () => {
  assert.equal(textOf("<p>Tom&#8217;s &amp; <em>co</em></p>\n"), "Tom’s & co");
});

// ------------------------------------------------------------------------------------------------ commands

const settings = (dir, extra = {}) => { const p = join(dir, "cms.json"); writeFileSync(p, JSON.stringify({ type: "wordpress", url: API, ...extra })); return p; };

test("cms export (wordpress): writes every recorded post, reports fields, calls are GET only", async () => {
  const dir = tmp();
  const posts = join(dir, "posts");
  const w = wpDeps();
  const { code, report } = await run(["export", "--dir", posts, "--settings", settings(dir)], w.deps);
  assert.equal(code, 0, JSON.stringify(report.skipped));
  assert.equal(report.cms, "wordpress");
  assert.equal(report.listed, 5);
  assert.equal(report.written.length, 5);
  assert.deepEqual(report.skipped, []);
  assert.ok(report.written.includes(ARABIC_SLUG));
  assert.deepEqual(readdirSync(posts).sort(), report.written.map((s) => `${s}.md`).sort());
  assert.equal(report.fieldsPresent.title, 5);
  assert.equal(report.fieldsPresent.canonical, 5);
  assert.equal(report.fieldsPresent.image, 3); // two posts have no featured image
  assert.deepEqual(report.noYoast, []);
  assert.deepEqual(report.taxonomies, { categories: "ok", tags: "ok" });
  assert.ok(report.opaque.length >= 3);
  assert.ok(report.calls.every((c) => c.method === "GET" && c.status === 200));
  assert.ok(w.log.every((l) => l.method === "GET"));
  assert.equal(w.log.length, 3); // posts, categories, tags
  // validate (offline) accepts the exported folder.
  const v = await run(["validate", "--dir", posts, "--settings", settings(dir)], w.deps);
  assert.equal(v.code, 0, JSON.stringify(v.report.results.filter((r) => r.errors.length)));
  assert.equal(w.log.length, 3);
});

test("cms export (wordpress) --dry writes nothing", async () => {
  const dir = tmp();
  const { code, report } = await run(["export", "--dir", join(dir, "posts"), "--cms", "wordpress", "--url", API, "--dry"], wpDeps().deps);
  assert.equal(code, 0);
  assert.equal(report.written.length, 5);
  assert.ok(!readdirSync(dir).includes("posts"));
});

test("cms export (wordpress): a failing taxonomy endpoint falls back to embedded terms", async () => {
  const dir = tmp();
  const w = wpDeps({ override: { "/blog/wp-json/wp/v2/tags?per_page=100": { status: 401, body: { code: "rest_forbidden", message: "no" } } } });
  const { code, report } = await run(["export", "--dir", join(dir, "posts"), "--settings", settings(dir)], w.deps);
  assert.equal(code, 0);
  assert.equal(report.taxonomies.tags, "HTTP 401");
  const p64 = parseMirror(readFileSync(join(dir, "posts", `${report.written.find((s) => s.startsWith("%f0"))}.md`), "utf8"));
  assert.ok(p64.meta.tags.length === 5 && p64.meta.tags.every((t) => !t.startsWith("#")));
});

test("cms inspect and post (wordpress)", async () => {
  const dir = tmp();
  const w = wpDeps({ override: { "/blog/wp-json/wp/v2/posts?per_page=1&_fields=id,slug,yoast_head_json": { status: 200, headers: { "x-wp-total": "5", "x-wp-totalpages": "5" }, body: [{ id: 135, slug: "x", yoast_head_json: { title: "t" } }] } } });
  const i = await run(["inspect", "--settings", settings(dir)], w.deps);
  assert.equal(i.code, 0);
  assert.equal(i.report.wpV2, true);
  assert.equal(i.report.yoast, true);
  assert.equal(i.report.yoastHeadOnPosts, true);
  assert.equal(i.report.posts, 5);
  assert.ok(i.report.authentication.includes("application-passwords"));
  const p = await run(["post", "--slug", ARABIC_SLUG, "--settings", settings(dir)], w.deps);
  assert.equal(p.code, 0);
  assert.equal(p.report.id, 133);
  assert.equal(p.report.slug, ARABIC_SLUG);
  assert.equal(p.report.roundTrip.ok, true);
  const missing = await run(["post", "--id", "999999", "--settings", settings(dir)], w.deps);
  assert.equal(missing.code, 1);
  assert.equal(missing.report.status, 404);
  assert.match(missing.report.url, /\/wp\/v2\/posts\/999999/);
});

test("by default every write command refuses for wordpress before any request", async () => {
  const dir = tmp();
  for (const sub of ["draft", "publish", "discard", "preview-check"]) {
    const w = wpDeps();
    const { code, report } = await run([sub, "--file", join(dir, "x.md"), "--settings", settings(dir)], w.deps);
    assert.equal(code, 3, sub);
    assert.equal(report.refusal, "wordpress-writes-off");
    assert.equal(report.error, WORDPRESS_WRITES_OFF);
    assert.equal(w.log.length, 0, `${sub} made a request`);
  }
  assert.equal(WORDPRESS_WRITES_OFF, 'WordPress writes are not enabled (the settings file needs "writes": true, and WORDPRESS_USER + WORDPRESS_APP_PASSWORD hold an Application Password)');
});

test("the cms type comes from --cms or the settings file; anything else stays on EmDash", () => {
  const dir = tmp();
  assert.equal(cmsTypeOf({ cms: "wordpress" }), "wordpress");
  assert.equal(cmsTypeOf({ settings: settings(dir) }), "wordpress");
  assert.equal(cmsTypeOf({}), null);
  assert.equal(cmsTypeOf({ cms: "emdash", settings: settings(dir) }), null);
  const em = join(dir, "em.json"); writeFileSync(em, JSON.stringify({ collection: "posts" }));
  assert.equal(cmsTypeOf({ settings: em }), null);
  const bad = join(dir, "bad.json"); writeFileSync(bad, "{not json");
  assert.equal(cmsTypeOf({ settings: bad }), null);
});

test("without a wordpress type, cms commands take the EmDash path as before", async () => {
  // EmDash's export with no URL fails in the EmDash client, not in the WordPress code.
  const dir = tmp();
  const saved = process.env.EMDASH_URL;
  delete process.env.EMDASH_URL;
  try { await assert.rejects(run(["export", "--dir", join(dir, "posts")], { fetch: async () => { throw new Error("no request expected"); } }), /EmDash URL is missing/); }
  finally { if (saved !== undefined) process.env.EMDASH_URL = saved; }
  await assert.rejects(run(["inspect"], {}), /usage: cms export\|validate\|draft\|publish\|discard\|preview-check\|schema\|media-refs/);
});
