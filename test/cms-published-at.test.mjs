// a publish of a post that is already live keeps its published date, and never stamps the publish time on a live post
// that has no date. EmDash 0.1.0 (read in its source): ContentRepository.publish sets published_at = COALESCE(published_at, now),
// and PUT /content/{collection}/{id} (contentUpdateBody) has no publishedAt, so a null date cannot be set or restored by the
// API. Against the in-memory EmDash 0.1.0 stand-in (its publish does the same COALESCE) and a real local git repository.
// Synthetic content only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fakeEmDash } from "./fixtures/fake-emdash.mjs";
import { cms } from "../src/cms/commands.mjs";
import { parseMirror, stringifyMirror } from "../src/cms/mirror.mjs";

const URL_ = "https://cms.example.test";
const OLD = "2026-04-18T13:46:05.502Z";
const para = (text, key = "p") => ({ _type: "block", _key: key, style: "normal", markDefs: [], children: [{ _type: "span", _key: key + "s", text, marks: [] }] });
const bodyText = (row) => row.data.content.map((b) => b.children.map((c) => c.text).join("")).join("\n");

const site = () => fakeEmDash({ previewSecret: true, posts: [
  { slug: "dated", publishedAt: OLD, data: { title: "Dated", content: [para("Dated words here.")] }, seo: { title: "Dated SEO" } },
  { slug: "undated", publishedAt: null, data: { title: "Undated", content: [para("Undated words here.")] }, seo: { title: "Undated SEO" } },
] });

async function run(args, fake, { fetch } = {}) {
  const flags = {}; const positional = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a.startsWith("--")) { const k = a.slice(2); if (args[i + 1] !== undefined && !args[i + 1].startsWith("--")) flags[k] = args[++i]; else flags[k] = true; }
    else positional.push(a);
  }
  const saved = { log: console.log, url: process.env.EMDASH_URL, token: process.env.EMDASH_TOKEN, proven: process.env.EMDASH_REVISIONS_PROVEN };
  const lines = [];
  console.log = (s) => lines.push(String(s));
  process.env.EMDASH_URL = URL_; process.env.EMDASH_TOKEN = "test-token-not-real"; delete process.env.EMDASH_REVISIONS_PROVEN;
  try { const code = await cms({ flags, positional }, { fetch: fetch || fake.fetch }); return { code, report: JSON.parse(lines.join("\n")), raw: lines.join("\n") }; }
  finally {
    console.log = saved.log;
    for (const [k, v] of [["EMDASH_URL", saved.url], ["EMDASH_TOKEN", saved.token], ["EMDASH_REVISIONS_PROVEN", saved.proven]]) if (v === undefined) delete process.env[k]; else process.env[k] = v;
  }
}

async function repo(fake) {
  const dir = mkdtempSync(join(tmpdir(), "cms-published-at-"));
  const git = (...a) => execFileSync("git", a, { cwd: dir, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }).trim();
  git("init", "-q", "-b", "main"); git("config", "user.email", "t@example.test"); git("config", "user.name", "t");
  const settings = join(dir, "cms.json");
  writeFileSync(settings, JSON.stringify({ collection: "posts", revisionsProven: true }));
  const posts = join(dir, "posts");
  await run(["export", "--dir", posts], fake);
  git("add", "-A"); git("commit", "-qm", "seed");
  const base = git("rev-parse", "HEAD");
  const file = (slug) => join(posts, `${slug}.md`);
  const edit = (slug, fn) => { const p = parseMirror(readFileSync(file(slug), "utf8")); fn(p); writeFileSync(file(slug), stringifyMirror(p.meta, p.body)); };
  const commit = (msg) => { git("add", "-A"); git("commit", "-qm", msg); };
  const cmd = (name, slug, ...extra) => run([name, "--file", file(slug), "--settings", settings, "--base-ref", base, ...extra], fake);
  return { dir, base, git, file, edit, commit, cmd, newPost: (slug, title, body) => writeFileSync(file(slug), `---\ntitle: ${JSON.stringify(title)}\nslug: ${JSON.stringify(slug)}\n---\n\n${body}\n`) };
}
const writes = (fake) => fake.log.filter((l) => l.method !== "GET");
const publishes = (fake) => fake.log.filter((l) => l.method === "POST" && l.path.endsWith("/publish"));
const pending = (row) => !!row.draftRevisionId && row.draftRevisionId !== row.liveRevisionId;

test("the export has the shape the tests rely on: one dated and one undated live post", async () => {
  const fake = site(); const r = await repo(fake);
  assert.equal(parseMirror(readFileSync(r.file("dated"), "utf8")).meta.publishedAt, OLD);
  assert.equal(parseMirror(readFileSync(r.file("undated"), "utf8")).meta.publishedAt, null);
});

test("a dated live post keeps its published date on a republish; the modified time moves", async () => {
  const fake = site(); const r = await repo(fake);
  const updatedBefore = fake.find("dated").updatedAt;
  r.edit("dated", (p) => { p.body = p.body.replace("Dated words here.", "Dated words, edited."); }); r.commit("edit");
  const d = await r.cmd("publish", "dated");
  assert.equal(d.code, 0, d.raw);
  assert.equal(publishes(fake).length, 1, "it really published");
  assert.match(bodyText(fake.find("dated")), /edited/);
  assert.equal(fake.find("dated").publishedAt, OLD);
  assert.equal(d.report.publishedAtBefore, OLD);
  assert.equal(d.report.publishedAtAfter, OLD);
  assert.equal(d.report.datePreserved, true);
  assert.notEqual(fake.find("dated").updatedAt, updatedBefore, "dateModified (updatedAt) is allowed to move");
});

test("a live post with NO date is refused before any write (exit 3, no-published-at), live row and drafts untouched", async () => {
  const fake = site(); const r = await repo(fake);
  r.edit("undated", (p) => { p.body = p.body.replace("Undated words here.", "Undated words, edited."); }); r.commit("edit");
  const row = fake.find("undated"); const before = structuredClone({ data: row.data, publishedAt: row.publishedAt, status: row.status, version: row.version });
  const n = writes(fake).length;
  const d = await r.cmd("publish", "undated");
  assert.equal(d.code, 3, d.raw);
  assert.equal(d.report.refusal, "no-published-at");
  assert.match(d.report.error, /no published date/);
  assert.equal(writes(fake).length, n, "not one write");
  assert.equal(publishes(fake).length, 0);
  assert.equal(pending(fake.find("undated")), false, "no draft left behind");
  assert.deepEqual({ data: row.data, publishedAt: row.publishedAt, status: row.status, version: row.version }, before);
  assert.equal(row.publishedAt, null);
});

test("the dry run shows the same refusal (it is how a person finds out) and writes nothing", async () => {
  const fake = site(); const r = await repo(fake);
  r.edit("undated", (p) => { p.body = p.body.replace("Undated words here.", "Undated words, edited."); }); r.commit("edit");
  const d = await r.cmd("publish", "undated", "--dry");
  assert.equal(d.code, 3, d.raw);
  assert.equal(d.report.refusal, "no-published-at");
  assert.deepEqual(writes(fake), []);
});

test("a live post with no date and nothing to publish is not refused (the CMS already matches the file)", async () => {
  const fake = site(); const r = await repo(fake);
  const d = await r.cmd("publish", "undated");
  assert.equal(d.code, 0, d.raw);
  assert.equal(d.report.published, false);
  assert.deepEqual(writes(fake), []);
  assert.equal(fake.find("undated").publishedAt, null);
});

test("an SEO-only change on a live post with no date is not refused: no publish is called, the date stays null", async () => {
  const fake = site(); const r = await repo(fake);
  r.edit("undated", (p) => { p.meta.seoTitle = "Undated SEO, new"; }); r.commit("seo");
  const d = await r.cmd("publish", "undated");
  assert.equal(d.code, 0, d.raw);
  assert.equal(publishes(fake).length, 0);
  assert.equal(d.report.seoSet, true);
  assert.equal(fake.find("undated").publishedAt, null);
});

test("--allow-date-stamp lets a person accept the stamp: it publishes, says so, and the date is the publish time", async () => {
  const fake = site(); const r = await repo(fake);
  r.edit("undated", (p) => { p.body = p.body.replace("Undated words here.", "Undated words, edited."); }); r.commit("edit");
  const d = await r.cmd("publish", "undated", "--allow-date-stamp");
  assert.equal(d.code, 0, d.raw);
  assert.equal(d.report.dateStamp, true);
  assert.ok(d.report.highRisk.some((h) => /allow-date-stamp/.test(h)));
  assert.equal(publishes(fake).length, 1);
  assert.ok(fake.find("undated").publishedAt, "stamped with the publish time");
  assert.equal(d.report.publishedAtBefore, null);
});

test("the first publish of a new post keeps today's behaviour: no refusal, the date is the publish time", async () => {
  const fake = site(); const r = await repo(fake);
  r.newPost("fresh-post", "Fresh post", "Brand new words.");
  const d = await r.cmd("publish", "fresh-post");
  assert.equal(d.code, 0, d.raw);
  const row = fake.find("fresh-post");
  assert.equal(row.status, "published");
  assert.ok(row.publishedAt);
  assert.equal(d.report.dateStamp, undefined);
});

test("if the CMS ever moves a live post's date during publish, the run exits 2 (DANGER) after that post", async () => {
  const fake = site(); const r = await repo(fake);
  r.edit("dated", (p) => { p.body = p.body.replace("Dated words here.", "Dated words, edited."); }); r.commit("edit");
  const fetch = async (url, init) => {
    const res = await fake.fetch(url, init);
    if (init?.method === "POST" && String(url).endsWith("/publish")) fake.find("dated").publishedAt = "2030-01-01T00:00:00.000Z";
    return res;
  };
  const d = await run(["publish", "--file", r.file("dated"), "--settings", join(r.dir, "cms.json"), "--base-ref", r.base], fake, { fetch });
  assert.equal(d.code, 2, d.raw);
  assert.match(d.report.error, /DANGER: publishing "dated" changed its published date from 2026-04-18T13:46:05.502Z to 2030-01-01/);
});
