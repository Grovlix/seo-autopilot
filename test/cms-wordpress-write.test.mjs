// WordPress writes (src/cms/wordpress.mjs createWordPressWriter, cms draft|publish|unpublish|revisions for WordPress),
// against a local fake WordPress over real HTTP (test/fake-wordpress-server.mjs).
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { cms, wpBodyHash, WORDPRESS_WRITES_OFF } from "../src/cms/commands.mjs";
import { createWordPressWriter } from "../src/cms/wordpress.mjs";
import { parseMirror, stringifyMirror } from "../src/cms/mirror.mjs";
import { markdownToHtml } from "../src/cms/wp-html.mjs";
import { startFakeWordPress } from "./fake-wordpress-server.mjs";

const SLUG = "best-apps-for-a-new-store";
const jpeg = (seed) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1]), Buffer.from(`fake image ${seed} `.repeat(20)), Buffer.from([0xff, 0xd9])]);
const DEPS = { fetch: globalThis.fetch, sleep: async () => {}, minDelayMs: 0 };

/** A git repository with a settings file, a media and a cover folder, and one new post file. */
function site(wp, { writes = true, meta = {}, body = null, settings = {} } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "cms-wp-write-"));
  execFileSync("git", ["init", "-q"], { cwd: dir });
  for (const d of ["posts", "media/p", "covers"]) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, "media/p/one.jpg"), jpeg("one"));
  writeFileSync(join(dir, "covers/cover.jpg"), jpeg("cover"));
  const st = join(dir, "cms.json");
  writeFileSync(st, JSON.stringify({ type: "wordpress", url: wp.url, mediaDir: "media", coverDir: "covers", ...(writes === null ? {} : { writes }), ...settings }));
  const file = join(dir, "posts", `${SLUG}.md`);
  writeFileSync(file, stringifyMirror({ slug: SLUG, title: "Best apps for a new store", excerpt: "How to pick them.", seoTitle: null, seoDescription: null, noIndex: false, image: "/covers/cover.jpg", imageAlt: "A store dashboard", ...meta },
    body ?? "Intro paragraph with a [link](/blog/other/).\n\n## Criteria\n\n- Price\n- Support\n\n![The listing](/media/p/one.jpg)\n\nLast words.\n"));
  return { dir, st, file };
}

async function run(args, deps = DEPS, env = {}) {
  const flags = {}; const positional = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--")) { const k = a.slice(2); if (args[i + 1] !== undefined && !args[i + 1].startsWith("--")) flags[k] = args[++i]; else flags[k] = true; }
    else positional.push(a);
  }
  const saved = console.log, savedEnv = { ...process.env };
  const lines = [];
  console.log = (s) => lines.push(String(s));
  Object.assign(process.env, env);
  try { const code = await cms({ flags, positional }, deps); return { code, report: JSON.parse(lines.join("\n")), text: lines.join("\n") }; }
  finally { console.log = saved; for (const k of Object.keys(env)) if (savedEnv[k] === undefined) delete process.env[k]; else process.env[k] = savedEnv[k]; }
}
const creds = (wp) => ({ WORDPRESS_USER: wp.user, WORDPRESS_APP_PASSWORD: wp.password });
const cmd = (wp, sub, s, extra = []) => run([sub, "--file", s.file, "--settings", s.st, ...extra], DEPS, creds(wp));
const noDelete = (wp) => assert.ok(wp.state.log.every((l) => l.method !== "DELETE"), "a DELETE was sent");

// ------------------------------------------------------------------------------------------------ writes off (the default)

test("writes off (no \"writes\": true): every write command refuses before any request, with credentials set", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  for (const writes of [null, false, "off: not yet", "true", 1]) {
    const s = site(wp, { writes });
    for (const sub of ["draft", "publish", "unpublish", "discard", "preview-check"]) {
      const { code, report } = await cmd(wp, sub, s);
      assert.equal(code, 3, `${sub} writes=${JSON.stringify(writes)}`);
      assert.equal(report.refusal, "wordpress-writes-off");
      assert.equal(report.error, WORDPRESS_WRITES_OFF);
    }
  }
  assert.equal(wp.state.log.length, 0, "a request was sent");
});

test("writes off: --dry reads (GET only) and says what it would do", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  const s = site(wp, { writes: false });
  const { code, report } = await cmd(wp, "publish", s, ["--dry"]);
  assert.equal(code, 0, JSON.stringify(report));
  assert.equal(report.writes, false);
  assert.equal(report.wouldCreate, true);
  assert.ok(wp.state.log.length > 0);
  assert.deepEqual(wp.writes(), []);
});

test("the writer refuses a non-GET unless writes is exactly true, before sending", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  for (const writes of [false, "true", 1, undefined]) {
    const api = createWordPressWriter({ url: wp.url, user: wp.user, password: wp.password, writes, fetch: globalThis.fetch, sleep: async () => {}, minDelayMs: 0 });
    await assert.rejects(api.createPost({ title: "x" }), (e) => e.code === "wordpress-writes-off");
    await assert.rejects(api.uploadMedia({ filename: "a.jpg", type: "image/jpeg", bytes: jpeg("a"), slug: "x" }), (e) => e.code === "wordpress-writes-off");
    await assert.rejects(api.updatePost(5, { status: "draft" }), (e) => e.code === "wordpress-writes-off");
  }
  assert.equal(wp.state.log.length, 0);
});

test("the writer: https only (localhost excepted), no credentials in the URL, user and password together", () => {
  const mk = (o) => () => createWordPressWriter({ fetch: async () => { throw new Error("no"); }, ...o });
  assert.throws(mk({ url: "http://example.com/wp-json/", user: "u", password: "p" }), /https/);
  assert.throws(mk({ url: "https://u:p@example.com/wp-json/" }), /user name or password/);
  assert.throws(mk({ url: "https://example.com/wp-json/?x=1" }), /query/);
  assert.throws(mk({ url: "https://example.com/wp-json/", user: "u" }), /both/);
  assert.doesNotThrow(mk({ url: "https://example.com/wp-json/", user: "u", password: "p" }));
});

test("no credentials: refused (exit 3) and nothing is sent", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  const s = site(wp);
  const { code, report } = await run(["publish", "--file", s.file, "--settings", s.st], DEPS, { WORDPRESS_USER: "", WORDPRESS_APP_PASSWORD: "" });
  assert.equal(code, 3);
  assert.equal(report.refusal, "wordpress-no-credentials");
  assert.equal(wp.state.log.length, 0);
});

// ------------------------------------------------------------------------------------------------ the happy path

test("draft: media uploaded and read back, cover alt set, the post created as a draft and read back; nothing published", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  const s = site(wp);
  const { code, report, text } = await cmd(wp, "draft", s);
  assert.equal(code, 0, text);
  assert.equal(report.status, "draft");
  assert.equal(report.readBack.draft.ok, true);
  assert.equal(report.readBack.draft.rawExact, true);
  assert.equal(report.media.length, 2);
  assert.ok(report.media.every((m) => m.uploaded && m.verified));
  const p = wp.state.posts.get(report.id);
  assert.equal(p.status, "draft");
  assert.equal(p.slug, SLUG);
  assert.equal(p.author, wp.state.userId);
  const cover = [...wp.state.media.values()].find((m) => m.sha1 === createHashHex(jpeg("cover")));
  assert.equal(p.featured_media, cover.id);
  assert.equal(cover.alt_text, "A store dashboard");
  assert.match(cover.slug, /^sha1-[0-9a-f]{40}$/);
  // The body points at the uploaded image, not the local path; classic HTML, no block comments.
  assert.ok(p.content.includes(`${wp.origin}/blog/wp-content/uploads/2026/12/one.jpg`));
  assert.ok(!p.content.includes("/media/p/one.jpg"));
  assert.ok(!p.content.includes("<!-- wp:"));
  assert.match(report.previewUrl, /\?p=\d+&preview=true$/);
  assert.ok(!wp.state.log.some((l) => l.method === "POST" && /posts\/\d+$/.test(l.path)), "the draft was updated or published");
  // The Application Password never shows in the output.
  assert.ok(!text.includes(wp.password.replace(/\s/g, "")) && !text.includes(Buffer.from(`${wp.user}:${wp.password.replace(/\s+/g, "")}`).toString("base64")));
  noDelete(wp);
});

const createHashHex = (b) => execFileSync("shasum", ["-a", "1"], { input: b }).toString().split(" ")[0];

test("publish after draft: the same draft is reused, media reused (no second upload), published, read back, written back", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  const s = site(wp);
  const d = await cmd(wp, "draft", s);
  assert.equal(d.code, 0, d.text);
  const uploadsBefore = wp.state.log.filter((l) => l.method === "POST" && /media$/.test(l.path)).length;
  const { code, report, text } = await cmd(wp, "publish", s, ["--write-back"]);
  assert.equal(code, 0, text);
  assert.equal(report.reusedDraft, d.report.id);
  assert.equal(report.id, d.report.id);
  assert.equal(report.status, "publish");
  assert.equal(report.verified, true);
  assert.equal(report.readBack.live.ok, true);
  assert.equal(wp.state.log.filter((l) => l.method === "POST" && /media$/.test(l.path)).length, uploadsBefore, "an image was uploaded twice");
  assert.ok(report.media.every((m) => m.reused && m.verified));
  assert.ok(report.revisions.count >= 1);
  assert.equal(wp.state.posts.size, 1);
  const back = parseMirror(readFileSync(s.file, "utf8"));
  assert.equal(back.meta.id, String(d.report.id));
  assert.equal(back.meta.status, "publish");
  assert.match(back.meta.publishedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
  assert.equal(back.meta.image, "/covers/cover.jpg", "the file keeps its local cover path");
  noDelete(wp);
});

test("publish straight from a new file; a second run with the written-back id writes nothing", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  const s = site(wp);
  const first = await cmd(wp, "publish", s, ["--write-back"]);
  assert.equal(first.code, 0, first.text);
  assert.deepEqual(first.report.written.map((w) => w.what), ["media", "media", "media-alt", "create-draft", "publish"]);
  execFileSync("git", ["add", "-A"], { cwd: s.dir }); execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "v1"], { cwd: s.dir });
  const writesBefore = wp.writes().length;
  const again = await cmd(wp, "publish", s, ["--base-ref", "HEAD"]);
  assert.equal(again.code, 0, again.text);
  assert.equal(again.report.published, false);
  assert.equal(wp.writes().length, writesBefore, "the second run wrote");
});

test("update a live post: only the changed field is sent, read back, the rest untouched", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  const s = site(wp);
  assert.equal((await cmd(wp, "publish", s, ["--write-back"])).code, 0);
  execFileSync("git", ["add", "-A"], { cwd: s.dir }); execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "v1"], { cwd: s.dir });
  const p = parseMirror(readFileSync(s.file, "utf8"));
  writeFileSync(s.file, stringifyMirror(p.meta, p.body.replace("Last words.", "Last words, edited.")));
  const n = wp.writes().length;
  const { code, report, text } = await cmd(wp, "publish", s, ["--base-ref", "HEAD"]);
  assert.equal(code, 0, text);
  const sent = wp.writes().slice(n);
  assert.equal(sent.length, 1, JSON.stringify(sent));
  assert.deepEqual(report.written.find((w) => w.what === "update-live").fields, ["content"]);
  assert.ok(wp.state.posts.get(Number(p.meta.id)).content.includes("Last words, edited."));
  assert.equal(report.readBack.live.ok, true);
});

test("a live post changed in WordPress since the previous version: refused, nothing written", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  const s = site(wp);
  assert.equal((await cmd(wp, "publish", s, ["--write-back"])).code, 0);
  execFileSync("git", ["add", "-A"], { cwd: s.dir }); execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "v1"], { cwd: s.dir });
  const p = parseMirror(readFileSync(s.file, "utf8"));
  wp.state.posts.get(Number(p.meta.id)).title = "Edited in the admin";
  writeFileSync(s.file, stringifyMirror(p.meta, p.body.replace("Last words.", "Other words.")));
  const n = wp.writes().length;
  const { code, report } = await cmd(wp, "publish", s, ["--base-ref", "HEAD"]);
  assert.equal(code, 3);
  assert.equal(report.refusal, "live-changed");
  assert.equal(wp.writes().length, n);
});

test("unpublish: back to draft (never deleted), slug and content unchanged, read back", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  const s = site(wp);
  assert.equal((await cmd(wp, "publish", s, ["--write-back"])).code, 0);
  const id = Number(parseMirror(readFileSync(s.file, "utf8")).meta.id);
  const before = { ...wp.state.posts.get(id) };
  const { code, report, text } = await cmd(wp, "unpublish", s);
  assert.equal(code, 0, text);
  assert.equal(report.unpublished, true);
  assert.equal(report.verified, true);
  const after = wp.state.posts.get(id);
  assert.equal(after.status, "draft");
  assert.equal(after.slug, before.slug);
  assert.equal(after.content, before.content);
  noDelete(wp);
  // Again: already a draft, nothing sent.
  const n = wp.writes().length;
  const again = await cmd(wp, "unpublish", s);
  assert.equal(again.code, 0);
  assert.equal(again.report.unpublished, false);
  assert.equal(wp.writes().length, n);
});

test("discard never deletes on WordPress (exit 4), and nothing is sent", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  const s = site(wp);
  const { code, report } = await cmd(wp, "discard", s);
  assert.equal(code, 4);
  assert.equal(report.discarded, false);
  assert.equal(wp.state.log.length, 0);
});

test("revisions: read only", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  const s = site(wp);
  const d = await cmd(wp, "publish", s);
  const n = wp.writes().length;
  const { code, report } = await run(["revisions", "--id", String(d.report.id), "--settings", s.st], DEPS, creds(wp));
  assert.equal(code, 0);
  assert.equal(report.count, 2); // the draft save and the publish
  assert.equal(report.contentHash, wpBodyHash(wp.state.posts.get(d.report.id).content));
  assert.equal(wp.writes().length, n);
});

// ------------------------------------------------------------------------------------------------ failures stop the run

for (const status of [401, 403, 500]) {
  test(`HTTP ${status} on creating the post: stops at once, no retry, the report lists the media already written`, async (t) => {
    const wp = await startFakeWordPress(); t.after(wp.close);
    wp.state.faults.push({ method: "POST", path: /\/wp\/v2\/posts$/, status, code: `fault_${status}` });
    const s = site(wp);
    const { code, report } = await cmd(wp, "publish", s);
    assert.equal(code, 1);
    assert.equal(report.status, status);
    assert.deepEqual(report.written.map((w) => w.what).filter((w) => w === "media"), ["media", "media"]);
    assert.ok(!report.written.some((w) => /draft|publish/.test(w.what)));
    assert.equal(wp.state.log.filter((l) => l.method === "POST" && /\/posts$/.test(l.path)).length, 1, "retried");
    assert.equal(wp.state.posts.size, 0);
  });
}

test("HTTP 403 on publish: the draft stays a draft, the report says it was created", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  wp.state.faults.push({ method: "POST", path: /\/wp\/v2\/posts\/\d+$/, status: 403, code: "rest_cannot_publish" });
  const s = site(wp);
  const { code, report } = await cmd(wp, "publish", s);
  assert.equal(code, 1);
  assert.equal(report.status, 403);
  assert.equal(report.code, "rest_cannot_publish");
  assert.ok(report.written.some((w) => w.what === "create-draft"));
  assert.equal([...wp.state.posts.values()][0].status, "draft");
});

test("HTTP 500 on the second image: stops; the first upload is listed and reused by the next run", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  const s = site(wp);
  // Let the first upload pass, then fail the next one.
  const fault = { method: "POST", path: /\/wp\/v2\/media$/, status: 500, code: "internal" };
  const realFetch = globalThis.fetch; let uploads = 0;
  const deps = { ...DEPS, fetch: async (u, o) => { if (o?.method === "POST" && /\/media$/.test(String(u)) && ++uploads === 2) wp.state.faults.push({ ...fault, times: 1 }); return realFetch(u, o); } };
  const r = await run(["publish", "--file", s.file, "--settings", s.st], deps, creds(wp));
  assert.equal(r.code, 1, r.text);
  assert.deepEqual(r.report.written.map((w) => w.what), ["media"]);
  assert.equal(wp.state.media.size, 1);
  const again = await cmd(wp, "publish", s);
  assert.equal(again.code, 0, again.text);
  assert.equal(wp.state.media.size, 2, "the first image was uploaded again");
});

test("a write that times out: reported as uncertain, not retried", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  wp.state.faults.push({ method: "POST", path: /\/wp\/v2\/posts$/, hang: true });
  const s = site(wp, { settings: { timeoutMs: 300 } });
  const { code, report } = await cmd(wp, "publish", s);
  assert.equal(code, 1);
  assert.equal(report.uncertain, true);
  assert.match(report.error, /timed out.*not retried/);
  assert.equal(wp.state.log.filter((l) => l.method === "POST" && /\/posts$/.test(l.path)).length, 1);
});

// ------------------------------------------------------------------------------------------------ refusals and mismatches

test("slug collision at publish (a draft of another user holds the slug): put back to draft, exit 2, nothing live under -2", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  wp.addPost({ slug: SLUG, status: "draft", author: 1, title: "Someone else's draft" }); // hidden from this user
  const s = site(wp);
  const { code, report, text } = await cmd(wp, "publish", s);
  assert.equal(code, 2, text);
  assert.equal(report.refusal, "slug-collision");
  assert.equal(report.rolledBack, true);
  const mine = [...wp.state.posts.values()].find((p) => p.author === wp.state.userId);
  assert.equal(mine.status, "draft");
  assert.deepEqual(report.written.map((w) => w.what).slice(-2), ["publish", "unpublish"]);
  assert.equal([...wp.state.posts.values()].filter((p) => p.status === "publish").length, 0);
});

test("a published post of someone else holds the slug: refused before any write", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  wp.addPost({ slug: SLUG, title: "Older post", content: "<p>Other</p>" });
  const s = site(wp);
  const { code, report } = await cmd(wp, "publish", s);
  assert.equal(code, 3);
  assert.equal(report.refusal, "slug-taken");
  assert.deepEqual(wp.writes(), []);
});

test("a visible draft not made from this file: refused (foreign-draft)", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  wp.addPost({ slug: SLUG, status: "draft", author: wp.state.userId, title: "Something else", content: "<p>x</p>" });
  const s = site(wp);
  const { code, report } = await cmd(wp, "publish", s);
  assert.equal(code, 3);
  assert.equal(report.refusal, "foreign-draft");
  assert.deepEqual(wp.writes(), []);
});

test("read-back mismatch (the site strips markup on save): exit 2, the draft stays unpublished", async (t) => {
  const wp = await startFakeWordPress({ kses: (html) => html.replace(/<h2>.*?<\/h2>/g, "") }); t.after(wp.close);
  const s = site(wp);
  const { code, report } = await cmd(wp, "publish", s);
  assert.equal(code, 2);
  assert.equal(report.refusal, "read-back-mismatch");
  assert.equal(report.readBack.draft.ok, false);
  assert.ok(report.readBack.draft.problems.includes("content"));
  assert.ok(!report.written.some((w) => w.what === "publish"));
  assert.equal([...wp.state.posts.values()][0].status, "draft");
});

test("categories and tags: existing terms by slug only; a missing one is refused, never created", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  const bad = site(wp, { meta: { categories: ["guides", "no-such-term"] } });
  const r1 = await cmd(wp, "publish", bad);
  assert.equal(r1.code, 3);
  assert.equal(r1.report.refusal, "term-missing");
  assert.deepEqual(wp.writes(), []);
  const ok = site(wp, { meta: { categories: ["guides"], tags: ["salla"] } });
  const r2 = await cmd(wp, "publish", ok);
  assert.equal(r2.code, 0, r2.text);
  const p = wp.state.posts.get(r2.report.id);
  assert.deepEqual(p.categories, [4]);
  assert.deepEqual(p.tags, [9]);
  assert.ok(!wp.state.log.some((l) => l.method !== "GET" && /categories|tags/.test(l.path)));
});

test("SEO fields: refused when the REST API cannot write them (no seoMeta), written through seoMeta when set", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  const s = site(wp, { meta: { seoDescription: "A description." } });
  const r1 = await cmd(wp, "publish", s);
  assert.equal(r1.code, 3);
  assert.equal(r1.report.refusal, "seo-not-writable");
  assert.deepEqual(wp.writes(), []);
  const s2 = site(wp, { meta: { seoDescription: "A description." }, settings: { seoMeta: { description: "footnotes" } } });
  const r2 = await cmd(wp, "publish", s2);
  assert.equal(r2.code, 0, r2.text);
  assert.equal(wp.state.posts.get(r2.report.id).meta.footnotes, "A description.");
});

test("a user without publish_posts: refused before any write", async (t) => {
  const wp = await startFakeWordPress({ roles: ["author"], capabilities: { edit_posts: true, publish_posts: false, upload_files: false } }); t.after(wp.close); // an Author whose publish_posts a filter removed (a Contributor is refused by role, C1)
  const s = site(wp);
  const { code, report } = await cmd(wp, "publish", s);
  assert.equal(code, 3);
  assert.equal(report.refusal, "wordpress-no-capability");
  assert.deepEqual(wp.writes(), []);
});

test("a wrong Application Password: 401 on the first read, nothing written", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  const s = site(wp);
  const { code, report } = await run(["publish", "--file", s.file, "--settings", s.st], DEPS, { WORDPRESS_USER: wp.user, WORDPRESS_APP_PASSWORD: "wrong" });
  assert.equal(code, 1);
  assert.equal(report.status, 401);
  assert.deepEqual(wp.writes(), []);
});

test("draft refuses a live post (WordPress keeps no separate draft of it)", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  const s = site(wp);
  assert.equal((await cmd(wp, "publish", s, ["--write-back"])).code, 0);
  const n = wp.writes().length;
  const { code, report } = await cmd(wp, "draft", s);
  assert.equal(code, 3);
  assert.equal(report.refusal, "wordpress-live-no-draft");
  assert.equal(wp.writes().length, n);
});

test("the body sent is the classic HTML of markdownToHtml", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  const s = site(wp, { meta: { image: null, imageAlt: null }, body: "One.\n\n## Two\n\nThree.\n" });
  const r = await cmd(wp, "draft", s);
  assert.equal(r.code, 0, r.text);
  assert.equal(wp.state.posts.get(r.report.id).content, markdownToHtml("One.\n\n## Two\n\nThree.\n"));
  assert.equal(wp.state.media.size, 0);
});

// ------------------------------------------------------------------------------------------------ review of #22: slug at publish, after errors, re-runs

/** A fetch that runs every request, then misbehaves once after the publish: "read-503" (the next GET of a post answers 503),
 * "lost" (the publish lands but its response is lost), "lost-unreadable" (lost, and every later read of a post answers 503). */
function faultyFetch(mode) {
  let armed = false;
  return async (url, init = {}) => {
    const path = new URL(String(url)).pathname;
    const isPublish = init.method === "POST" && /\/wp\/v2\/posts\/\d+$/.test(path) && String(init.body || "").includes('"status":"publish"');
    const readPost = (!init.method || init.method === "GET") && /\/wp\/v2\/posts\/\d+$/.test(path);
    if (armed && readPost && (mode === "read-503" || mode === "lost-unreadable")) {
      if (mode === "read-503") armed = false;
      return new Response(JSON.stringify({ code: "cf_503", message: "Service Unavailable" }), { status: 503, headers: { "content-type": "application/json" } });
    }
    const res = await globalThis.fetch(url, init);
    if (isPublish) {
      armed = true;
      if (mode !== "read-503") { await res.arrayBuffer(); const e = new TypeError("fetch failed"); e.cause = { code: "ECONNRESET" }; throw e; }
    }
    return res;
  };
}
const postsOf = (wp) => [...wp.state.posts.values()].map((p) => ({ id: p.id, author: p.author, slug: p.slug, status: p.status }));
const liveOf = (wp) => postsOf(wp).filter((p) => p.status === "publish");

for (const mode of ["read-503", "lost"]) {
  test(`slug collision when ${mode === "read-503" ? "the read after the publish answers 503" : "the publish response is lost"}: back to draft, exit 2, nothing live; a re-run adds no post and names the leftover`, async (t) => {
    const wp = await startFakeWordPress(); t.after(wp.close);
    wp.addPost({ slug: SLUG, status: "draft", author: 1, title: "Someone else's draft" }); // hidden from this user
    const s = site(wp);
    const r1 = await run(["publish", "--file", s.file, "--settings", s.st], { ...DEPS, fetch: faultyFetch(mode) }, creds(wp));
    assert.equal(r1.code, 2, r1.text);
    assert.equal(r1.report.refusal, "slug-collision");
    assert.equal(r1.report.rolledBack, true);
    assert.equal(r1.report.liveAs, undefined);
    assert.deepEqual(liveOf(wp), [], "nothing live after run 1");
    const pub = r1.report.written.find((w) => w.what === "publish");
    assert.ok(pub, "the publish is in the written list even when its response was lost");
    if (mode === "lost") assert.equal(pub.uncertain, true);
    const mine = postsOf(wp).filter((p) => p.author === wp.state.userId);
    assert.equal(mine.length, 1);
    assert.equal(mine[0].slug, `${SLUG}-2`);
    const before = postsOf(wp).length;
    const r2 = await cmd(wp, "publish", s);
    assert.equal(r2.code, 3, r2.text);
    assert.equal(r2.report.refusal, "slug-leftover");
    assert.match(r2.report.error, new RegExp(`post ${mine[0].id} "${SLUG}-2" \\(draft\\)`));
    assert.equal(postsOf(wp).length, before, "the re-run created no post");
    assert.deepEqual(liveOf(wp), []);
    noDelete(wp);
  });
}

test("the publish response is lost and the post cannot be read: the report says MAYBE LIVE with the id, exit non-zero", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  wp.addPost({ slug: SLUG, status: "draft", author: 1, title: "Someone else's draft" });
  const s = site(wp);
  const r = await run(["publish", "--file", s.file, "--settings", s.st], { ...DEPS, fetch: faultyFetch("lost-unreadable") }, creds(wp));
  assert.notEqual(r.code, 0, r.text);
  const mine = postsOf(wp).find((p) => p.author === wp.state.userId);
  assert.match(r.report.liveAs, new RegExp(`MAYBE LIVE \\(post ${mine.id};`));
  assert.equal(r.report.uncertain, true);
});

test("a live leftover of this file under -2 (an older run): the re-run puts it back to draft, exit 2, and adds no post; LIVE as when that fails", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  wp.addPost({ slug: SLUG, status: "draft", author: 1, title: "Someone else's draft" });
  const s = site(wp);
  await run(["publish", "--file", s.file, "--settings", s.st], { ...DEPS, fetch: faultyFetch("read-503") }, creds(wp));
  const mine = postsOf(wp).find((p) => p.author === wp.state.userId);
  wp.state.posts.get(mine.id).status = "publish"; // as an older build left it: live under -2
  const before = postsOf(wp).length;
  const r = await cmd(wp, "publish", s);
  assert.equal(r.code, 2, r.text);
  assert.equal(r.report.refusal, "slug-leftover");
  assert.equal(r.report.rolledBack, true);
  assert.deepEqual(liveOf(wp), []);
  assert.equal(postsOf(wp).length, before);
  // the same, but the unpublish fails: LIVE as "<slug>-2" with the id
  wp.state.posts.get(mine.id).status = "publish";
  wp.state.faults.push({ method: "POST", path: new RegExp(`/wp/v2/posts/${mine.id}$`), status: 500, times: 1 });
  const f = await cmd(wp, "publish", s);
  assert.equal(f.code, 2, f.text);
  assert.equal(f.report.rolledBack, false);
  assert.match(f.report.liveAs, new RegExp(`LIVE as "${SLUG}-2" \\(post ${mine.id}\\)`));
  // a dry run never writes: it names the live leftover and stops
  const d = await cmd(wp, "publish", s, ["--dry"]);
  assert.equal(d.code, 3, d.text);
  assert.match(d.report.error, /LIVE as/);
});

test("an own post at <slug>-2 that this file did not make is left alone: the publish goes ahead", async (t) => {
  const wp = await startFakeWordPress(); t.after(wp.close);
  wp.addPost({ slug: `${SLUG}-2`, status: "publish", author: wp.state.userId, title: "Another article", content: "<p>Other</p>" });
  const s = site(wp);
  const r = await cmd(wp, "publish", s);
  assert.equal(r.code, 0, r.text);
  assert.equal(r.report.leftovers, undefined);
  assert.equal(liveOf(wp).length, 2);
});

test("role ceiling: no capabilities from users/me, or edit_others_posts (Editor, Administrator): refused before any write", async (t) => {
  for (const [capabilities, refusal] of [[null, "wordpress-no-capability"], [{ edit_posts: true, publish_posts: true, upload_files: true, edit_others_posts: true }, "wordpress-role-too-high"]]) {
    const wp = await startFakeWordPress({ roles: capabilities ? ["editor"] : ["author"], capabilities }); t.after(wp.close);
    const s = site(wp);
    for (const sub of ["draft", "publish"]) {
      const r = await cmd(wp, sub, s);
      assert.equal(r.code, 3, r.text);
      assert.equal(r.report.refusal, refusal, sub);
    }
    const u = await run(["unpublish", "--id", "200", "--settings", s.st], DEPS, creds(wp));
    assert.equal(u.code, 3, u.text);
    assert.equal(u.report.refusal, refusal, "unpublish");
    assert.deepEqual(wp.writes(), []);
  }
});

// ------------------------------------------------------------------------------------------------ review of #22, round 2 (C1, C2)

test("C1: roles must be exactly [\"author\"]: a filter-shaped admin, a super admin with no site role, missing roles or author plus another role are refused before any write", async (t) => {
  const caps = { publish_posts: true, upload_files: true, edit_posts: true }; // what an Author has: the capabilities alone pass
  for (const roles of [["administrator"], [], null, ["author", "editor"], ["Author"], ["contributor"]]) { // null: users/me returned no roles
    const wp = await startFakeWordPress({ roles, capabilities: caps }); t.after(wp.close);
    wp.addPost({ id: 200, slug: "mine", status: "publish", author: wp.state.userId, title: "Mine" });
    const s = site(wp);
    for (const sub of ["draft", "publish"]) {
      const r = await cmd(wp, sub, s);
      assert.equal(r.code, 3, `${JSON.stringify(roles)} ${sub}: ${r.text}`);
      assert.equal(r.report.refusal, "wordpress-role-not-author", `${JSON.stringify(roles)} ${sub}`);
    }
    const u = await run(["unpublish", "--id", "200", "--settings", s.st], DEPS, creds(wp));
    assert.equal(u.code, 3, u.text);
    assert.equal(u.report.refusal, "wordpress-role-not-author", `${JSON.stringify(roles)} unpublish`);
    assert.deepEqual(wp.writes(), [], JSON.stringify(roles));
  }
  // exactly ["author"] goes on (the default fake user)
  const wp = await startFakeWordPress(); t.after(wp.close);
  const r = await cmd(wp, "publish", site(wp));
  assert.equal(r.code, 0, r.text);
});

test("C2: WordPress schedules the publish (status future) under -2: put back to draft, exit 2, named; a re-run adds no post", async (t) => {
  const wp = await startFakeWordPress({ publishAs: "future" }); t.after(wp.close);
  wp.addPost({ slug: SLUG, status: "draft", author: 1, title: "Someone else's draft" }); // hidden from this user
  const s = site(wp);
  const r1 = await cmd(wp, "publish", s);
  assert.equal(r1.code, 2, r1.text);
  assert.equal(r1.report.refusal, "slug-collision");
  assert.equal(r1.report.rolledBack, true);
  assert.match(r1.report.error, new RegExp(`as "${SLUG}-2"`));
  const mine = postsOf(wp).filter((p) => p.author === wp.state.userId);
  assert.deepEqual(mine.map((p) => [p.slug, p.status]), [[`${SLUG}-2`, "draft"]]);
  const r2 = await cmd(wp, "publish", s);
  assert.equal(r2.code, 3, r2.text);
  assert.equal(r2.report.refusal, "slug-leftover");
  assert.equal(postsOf(wp).length, 2, "no post added");
  noDelete(wp);
});

test("C2: the publish response is lost and the read finds it scheduled (future) under -2: back to draft through the recovery, exit 2", async (t) => {
  const wp = await startFakeWordPress({ publishAs: "future" }); t.after(wp.close);
  wp.addPost({ slug: SLUG, status: "draft", author: 1, title: "Someone else's draft" });
  const s = site(wp);
  const r = await run(["publish", "--file", s.file, "--settings", s.st], { ...DEPS, fetch: faultyFetch("lost") }, creds(wp));
  assert.equal(r.code, 2, r.text);
  assert.equal(r.report.refusal, "slug-collision");
  assert.equal(r.report.rolledBack, true);
  assert.equal(r.report.afterError?.status, "future");
  assert.equal(r.report.liveAs, undefined);
  assert.deepEqual(postsOf(wp).filter((p) => p.author === wp.state.userId).map((p) => p.status), ["draft"]);
  noDelete(wp);
});

test("C2: the rollback of a scheduled -2 post fails: the report says LIVE as with the id, exit non-zero", async (t) => {
  const wp = await startFakeWordPress({ publishAs: "future" }); t.after(wp.close);
  wp.addPost({ slug: SLUG, status: "draft", author: 1, title: "Someone else's draft" });
  const s = site(wp);
  // every write after the publish fails: the put-back-to-draft cannot land
  let published = false;
  const fetch = async (url, init = {}) => {
    const body = String(init.body || "");
    if (published && init.method === "POST" && /\/wp\/v2\/posts\/\d+$/.test(new URL(String(url)).pathname)) return new Response(JSON.stringify({ code: "cf_503" }), { status: 503, headers: { "content-type": "application/json" } });
    const res = await globalThis.fetch(url, init);
    if (init.method === "POST" && body.includes('"status":"publish"')) published = true;
    return res;
  };
  const r = await run(["publish", "--file", s.file, "--settings", s.st], { ...DEPS, fetch }, creds(wp));
  assert.notEqual(r.code, 0, r.text);
  assert.equal(r.report.rolledBack, false);
  assert.match(r.report.liveAs, new RegExp(`^LIVE as "${SLUG}-2" \\(post \\d+\\)`));
});
