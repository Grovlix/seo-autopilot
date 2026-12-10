// seo-autopilot cms <export|validate|draft|publish|discard|preview-check|schema>: keep CMS posts as Markdown files in git.
//
//   export          read every published post, write <dir>/<slug>.md (only posts that convert back unchanged)
//   validate        check mirror files (and, with --base-ref, what a pull request changed); no network
//   draft           save one file as a CMS draft (live page unchanged) and ask for a preview link
//   publish         save one file as a draft, publish it, then set its SEO fields; also used to revert (publish the old file)
//   discard         remove the pending draft that draft made from one file at a closed pull request's head (its preview);
//                   live unchanged; --keep-refs a,b names refs (other open pull requests) whose preview must stay
//   preview-check   create one throwaway draft and prove it is invisible to the public and has a preview link
//   schema          can the token read the collection settings; are revisions and SEO on
//
// Connection: EMDASH_URL (or --url) and EMDASH_TOKEN (environment only, never a flag). Writes refuse to run on a live
// post unless the collection is known to keep drafts apart from the live post (see writeGuard below).
// Output: a JSON report on stdout. Exit codes: 0 ok, 1 error or invalid files, 2 published but the CMS does not match
// the file afterwards (or a discard moved the live post), 3 refused for safety (conflict, unknown revisions setting, slug
// taken; "refusal" in the report names the reason), 4 discard found no pending draft (nothing was done).

import { readFileSync, writeFileSync, readdirSync, existsSync, mkdirSync, lstatSync, realpathSync } from "node:fs";
import { join, dirname, basename, resolve, relative, isAbsolute } from "node:path";
import { execFileSync } from "node:child_process";
import { createClient, revisionsSupported, EmDashError } from "./emdash.mjs";
import { parseMirror, stringifyMirror, itemToMirror, stateOfItem, stateOfFile, diffState, partsFor, sameState, readOnlyOf, CONTENT_PARTS, validateFile, validateSet, draftData, draftMatches, seoPayload, writePlan, DEFAULT_FIELDS, LATIN_SLUG } from "./mirror.mjs";
import { fromMarkdown, countWords } from "./portable-text.mjs";
import { mediaOptions, prepareMedia, rewriteVersion, mediaRefsOf, mediaIndex, mediaUrlsIn, readLocal, coverRefOf, contentHash, MediaError, DEFAULT_PREFIX } from "./media.mjs";
import { mainScope, visibleText } from "../audit/extract.mjs";
import { createWordPressClient, createWordPressWriter, postToMirror, yoastOf, textOf, WordPressError, WRITES_OFF_CODE } from "./wordpress.mjs";
import { markdownToHtml, blocksOf } from "./wp-html.mjs";
import { createHash } from "node:crypto";

/** A refusal for safety (exit 3). code: a short machine-readable reason ("foreign-draft", "live-changed", ...). */
class Refused extends Error { constructor(msg, code = null) { super(msg); this.exit = 3; this.refusal = code; } }

/**
 * Why a post file may not be read or written, or null. A post file is a regular file directly inside the posts folder:
 * never a symbolic link (x.md -> ../../.git/config) and never a path that resolves somewhere else. A missing file is
 * null (the caller decides).
 */
export function unsafePostFile(file, dir = dirname(file)) {
  let st;
  try { st = lstatSync(file); } catch { return null; }
  if (st.isSymbolicLink()) return `${file} is a symbolic link; post files must be plain files`;
  if (!st.isFile()) return `${file} is not a plain file`;
  try { if (dirname(realpathSync(file)) !== realpathSync(dir)) return `${file} is not inside the posts folder ${dir}`; }
  catch (e) { return `${file}: ${e.code || e.message}`; }
  return null;
}

/**
 * Why a mirror folder may not be used, or null. It must sit inside the git repository that holds it (or, outside any
 * repository, inside the working folder), and no part of its path below that point may be a symbolic link: a linked
 * folder (posts -> ../../elsewhere) would let validate read and export write outside the repository. Links above the
 * repository (macOS /var -> /private/var) do not count. The folder need not exist yet (export creates it).
 */
export function mirrorFolderProblem(dir) {
  const abs = resolve(dir);
  // The repository is found along the path as written (git itself would follow a linked folder out of it).
  let anchor = null;
  for (let p = abs; ; p = dirname(p)) { if (existsSync(join(p, ".git"))) { anchor = p; break; } if (dirname(p) === p) break; }
  const kind = anchor ? "the git repository" : "the working folder";
  anchor ??= process.cwd();
  const under = relative(anchor, abs);
  if (under.startsWith("..") || isAbsolute(under)) return `mirror folder ${dir} is not inside ${kind} ${anchor}`;
  for (let p = abs; p !== anchor && dirname(p) !== p; p = dirname(p)) {
    let st = null;
    try { st = lstatSync(p); } catch { /* not created yet */ }
    if (st?.isSymbolicLink()) return `mirror folder ${dir}: ${p} is a symbolic link; the mirror folder must be a plain folder inside ${kind} ${anchor}`;
  }
  let start = abs;
  while (!existsSync(start)) start = dirname(start);
  const real = relative(realpathSync(anchor), realpathSync(start));
  if (real.startsWith("..") || isAbsolute(real)) return `mirror folder ${dir} is not inside ${kind} ${anchor}`;
  return null;
}
function checkFolder(dir) { const bad = mirrorFolderProblem(dir); if (bad) throw new Refused(bad); }

// A CMS slug becomes a file name: it must not hold path characters or start with a dot (EmDash 0.1.0 stores an
// explicit slug as given, so "../../x" is possible).
const unsafeSlug = (slug) => /[\/\\\0]/.test(slug) || slug.startsWith(".");

// --settings <file.json>: the site's settings (collection, urlPattern, fields, taxonomies, slugPattern, sitemap, rss,
// revisionsProven). Flags override them, except revisionsProven: when the settings file has it, only the file decides,
// so a person turns writes on by committing "revisionsProven": true after preview-check, not a job by passing a flag.
function options(flags) {
  const st = flags.settings ? JSON.parse(readFileSync(String(flags.settings), "utf8")) : {};
  const pick = (flag, key, dflt) => flags[flag] ?? st[key] ?? dflt;
  const collection = String(pick("collection", "collection", "posts"));
  const fields = { ...DEFAULT_FIELDS };
  for (const src of [st.fields, flags.fields]) for (const pair of String(src || "").split(",").filter(Boolean)) { const [k, v] = pair.split("="); if (k && v) fields[k.trim()] = v.trim(); }
  const fromSettings = typeof st.revisionsProven === "boolean";
  const slugPattern = pick("slug-pattern", "slugPattern", null);
  return {
    collection, fields,
    urlPattern: String(pick("url-pattern", "urlPattern", `/${collection}/{slug}`)),
    taxonomies: String(pick("taxonomies", "taxonomies", "category,tag")).split(",").map((s) => s.trim()).filter(Boolean),
    slugPattern: slugPattern ? new RegExp(String(slugPattern)) : LATIN_SLUG,
    sitemap: pick("sitemap", "sitemap", null),
    rss: pick("rss", "rss", null),
    revisionsProven: fromSettings ? st.revisionsProven === true : flags["revisions-proven"] === true || flags["revisions-proven"] === "true" || process.env.EMDASH_REVISIONS_PROVEN === "true",
    revisionsProvenFrom: fromSettings ? `settings file ${flags.settings}` : "flag or environment",
    // "revisionsProven": false in the settings file turns every write off, whatever the schema says (see writesOff).
    writesOff: fromSettings && st.revisionsProven !== true,
    // Local images (src/cms/media.mjs): null unless the settings file sets "mediaDir" (or --media-dir is given).
    media: mediaOptions(flags, st, flags.settings),
  };
}

function client(flags, fetchImpl) {
  return createClient({ url: flags.url || process.env.EMDASH_URL, token: process.env.EMDASH_TOKEN, fetch: fetchImpl });
}

const out = (report) => { console.log(JSON.stringify(report, null, 2)); return report; };
const pageUrl = (base, pattern, slug) => base + pattern.replace("{slug}", encodeURIComponent(slug));

/** A ref git will not read as an option (review R10 round 2, R6). Refs come from flags and callers' plans. */
const safeRef = (ref) => typeof ref === "string" && ref !== "" && !ref.startsWith("-") && !/[\0\n]/.test(ref);

/** The previous version of a file from git (a ref such as origin/main or a merge commit's first parent), or null. */
export function gitVersion(file, ref) {
  if (!safeRef(ref)) return null;
  try { return execFileSync("git", ["show", "--end-of-options", `${ref}:./${basename(file)}`], { cwd: dirname(resolve(file)), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); }
  catch { return null; }
}

function baseOf(file, flags) {
  if (flags.base) return existsSync(String(flags.base)) ? parseMirror(readFileSync(String(flags.base), "utf8")) : null;
  if (flags["base-ref"]) { const t = gitVersion(file, String(flags["base-ref"])); return t == null ? null : parseMirror(t); }
  return null;
}

// ------------------------------------------------------------------------------------------------ export

export async function exportCmd(flags, { fetch: f = globalThis.fetch } = {}) {
  const o = options(flags);
  const dir = String(flags.dir || "");
  if (!dir) throw new Error("--dir is required (the mirror folder)");
  checkFolder(dir);
  const api = client(flags, f);
  const status = flags.status === "all" ? undefined : String(flags.status || "published");
  const listed = await api.list(o.collection, { status });
  const report = { collection: o.collection, status: status || "all", listed: listed.length, written: [], skipped: [], opaque: [], pendingDrafts: [], noPublishedAt: [], noSlug: [], seoEnabled: null, liveRevision: 0, taxonomies: {} };
  if (!flags.dry) mkdirSync(dir, { recursive: true });
  // One file per slug: the same slug in two locales (allowed by EmDash) would overwrite one file, so both are skipped.
  const bySlug = new Map();
  for (const row of listed) if (row.slug) bySlug.set(row.slug, [...(bySlug.get(row.slug) || []), row]);
  for (const row of listed) {
    if (!row.slug) { report.noSlug.push(row.id); continue; }
    if (unsafeSlug(row.slug)) { report.skipped.push({ slug: row.slug, id: row.id, reason: "the slug has path characters or starts with a dot; it cannot be a file name" }); continue; }
    const same = bySlug.get(row.slug);
    if (same.length > 1) { report.skipped.push({ slug: row.slug, id: row.id, locale: row.locale ?? null, reason: `the same slug is used by ${same.length} posts (locales: ${same.map((r) => r.locale ?? "none").join(", ")}); one file per slug cannot hold them` }); continue; }
    const target = resolve(dir, `${row.slug}.md`);
    if (dirname(target) !== resolve(dir)) { report.skipped.push({ slug: row.slug, id: row.id, reason: "the file would be outside the mirror folder" }); continue; }
    if (unsafePostFile(target, dir)) { report.skipped.push({ slug: row.slug, id: row.id, reason: unsafePostFile(target, dir) }); continue; }
    const got = await api.get(o.collection, row.id);
    const item = got?.item || row;
    const terms = {};
    for (const t of o.taxonomies) {
      try { terms[t] = (await api.terms(o.collection, item.id, t)).map((x) => x.slug); report.taxonomies[t] = "ok"; }
      catch (e) { report.taxonomies[t] = e.code || "error"; terms[t] = []; }
    }
    const m = itemToMirror(item, { fields: o.fields, categories: terms.category || [], tags: terms.tag || [], rev: got?._rev ?? null });
    if (report.seoEnabled == null) report.seoEnabled = "seo" in item;
    if (item.liveRevisionId) report.liveRevision++;
    if (!item.publishedAt) report.noPublishedAt.push(item.slug);
    if (item.draftRevisionId && item.draftRevisionId !== item.liveRevisionId) report.pendingDrafts.push(item.slug);
    if (!m.roundTrip.ok) { report.skipped.push({ slug: item.slug, reason: "does not convert back unchanged", blocks: m.roundTrip.differences }); continue; }
    if (m.roundTrip.opaque) report.opaque.push({ slug: item.slug, blocks: m.roundTrip.opaque, why: [...new Set(m.roundTrip.problems.map((p) => p.reason))] });
    if (!flags.dry) writeFileSync(target, m.text);
    report.written.push(item.slug);
  }
  // Files for posts the CMS no longer lists are reported, never deleted.
  if (existsSync(dir)) {
    const have = new Set(listed.map((x) => x.slug));
    report.notInCms = readdirSync(dir).filter((n) => n.endsWith(".md")).map((n) => n.slice(0, -3)).filter((s) => !have.has(s));
  }
  if (o.sitemap) {
    const xml = await (await f(new URL(String(o.sitemap), api.base).toString())).text();
    // Compare paths, not whole URLs: sitemaps may name another host form (www) or repeat slashes ("//posts/x").
    const prefix = o.urlPattern.split("{slug}")[0];
    const pathOf = (u) => { try { return new URL(u.trim()).pathname.replace(/\/{2,}/g, "/"); } catch { return ""; } };
    const inMap = [...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map((x) => pathOf(x[1].replace(/&amp;/g, "&"))).filter((p) => p.startsWith(prefix) && p.length > prefix.length).map((p) => decodeURIComponent(p.slice(prefix.length).replace(/\/$/, "")));
    const listedSlugs = new Set(listed.map((x) => x.slug));
    report.sitemap = { posts: inMap.length, notListedByCms: inMap.filter((s) => !listedSlugs.has(s)), listedNotInSitemap: [...listedSlugs].filter((s) => !inMap.includes(s)) };
  }
  report.calls = api.calls.length;
  out(report);
  return report.skipped.length ? 1 : 0;
}

// ------------------------------------------------------------------------------------------------ validate

/** The media rules of src/cms/media.mjs checked offline (validate): every local image readable and allowed, no stray reference. */
function mediaProblems(parsed, media) {
  if (!media) return [];
  const bad = [];
  const folder = mirrorFolderProblem(media.dir);
  if (folder) return [folder.replace(/^mirror folder/, "media folder")];
  const refs = mediaRefsOf(parsed.body, media.prefix);
  if (refs.stray.length) bad.push(`the body points into the media folder (${media.prefix}) outside a whole-line image: ${refs.stray.slice(0, 3).map((x) => JSON.stringify(x)).join(", ")}`);
  const urls = [...new Set(refs.images)];
  if (urls.length > media.maxImages) bad.push(`${urls.length} different local images; the limit is ${media.maxImages}`);
  for (const u of urls) { try { readLocal(u, media); } catch (e) { if (e instanceof MediaError) bad.push(e.message); else throw e; } }
  const cover = coverRefOf(parsed, media);
  if (cover) { try { readLocal(cover, media.cover); } catch (e) { if (e instanceof MediaError) bad.push(`cover: ${e.message}`); else throw e; } }
  return bad;
}

export function validateCmd(flags) {
  const dir = flags.dir ? String(flags.dir) : null;
  let files = flags.files ? String(flags.files).split(",").map((s) => s.trim()).filter(Boolean) : [];
  if (!files.length && dir) files = readdirSync(dir).filter((n) => n.endsWith(".md")).map((n) => join(dir, n));
  if (!files.length) throw new Error("give --dir <mirror folder> or --files a.md,b.md");
  const o = options(flags);
  const withBase = !!(flags.base || flags["base-ref"]);
  const folderOf = (file) => dir || dirname(file);
  for (const d of new Set([...(dir ? [dir] : []), ...files.map(folderOf)])) checkFolder(d);
  const entries = [];
  const blocked = [];
  for (const file of files.filter((f) => existsSync(f) || unsafePostFile(f, folderOf(f)))) {
    const bad = unsafePostFile(file, folderOf(file));
    if (bad) { blocked.push({ file, errors: [bad], warnings: [], highRisk: [], facts: null, before: null }); continue; }
    entries.push({ file, parsed: parseMirror(readFileSync(file, "utf8")), base: baseOf(file, flags) });
  }
  // Slugs and ids must be unique across the whole folder (--dir, or else the changed files' own folder), not only the
  // changed files. Unsafe files in the folder are never read and make the result fail.
  const unsafe = [];
  const others = [];
  for (const d of new Set(files.map(folderOf))) {
    if (!existsSync(d)) continue;
    for (const n of readdirSync(d).filter((x) => x.endsWith(".md"))) {
      const p = join(d, n);
      if (files.some((x) => resolve(x) === resolve(p))) continue;
      const bad = unsafePostFile(p, d);
      if (bad) { unsafe.push(bad); continue; }
      others.push({ file: p, parsed: parseMirror(readFileSync(p, "utf8")), skip: true });
    }
  }
  const all = [...entries, ...others];
  const v = validateSet(all, { slugPattern: o.slugPattern, coverPrefix: o.media?.cover?.prefix });
  const results = v.results.filter((_, i) => !all[i].skip).map((r, i) => {
    const e = entries[i];
    const errors = [...r.errors];
    const id = e.parsed.meta.id;
    if (withBase && !e.base && id != null && id !== "") errors.push(`id "${id}" on a new file (it has no previous version): a new post gets its id from the CMS, and this one would point at another post`);
    errors.push(...mediaProblems(e.parsed, o.media));
    return { ...r, errors, before: e.base ? { words: validateFile(e.base).facts.words } : null };
  });
  results.push(...blocked);
  const report = { ok: results.every((r) => !r.errors.length) && !unsafe.length, files: results.length, results };
  if (unsafe.length) report.unsafe = unsafe;
  out(report);
  return report.ok ? 0 : 1;
}

// ------------------------------------------------------------------------------------------------ draft and publish

// A PUT with data on a collection without revisions overwrites the live post, so a write needs proof first: the
// schema says so (schema:read scope), or the operator ran preview-check and set --revisions-proven.
async function writeGuard(api, o, liveItem) {
  if (o.writesOff) throw new Refused(writesOffMessage(o), "writes-off");
  if (!liveItem || liveItem.status !== "published") return "not live";
  const r = await revisionsSupported(api, o.collection);
  if (r === true) return "schema";
  if (r === false) throw new Refused(`collection "${o.collection}" does not keep revisions: a draft save would change the live post`, "no-revisions");
  if (o.revisionsProven) return `proven by preview-check (${o.revisionsProvenFrom})`;
  throw new Refused(`revisions are not proven for this collection (${o.revisionsProvenFrom}); run "cms preview-check", and once it shows revisions: true set "revisionsProven": true in the settings file (or pass --revisions-proven when no settings file is used)`, "revisions-unproven");
}

// The settings file is what a person commits after preview-check; until it says true, no draft, publish or discard
// reaches the CMS, not even an SEO-only edit (which needs no draft) or a collection whose schema shows revisions.
const writesOffMessage = (o) => `writes are off: "revisionsProven" is false in the ${o.revisionsProvenFrom}; run "cms preview-check", and once it shows revisions: true commit "revisionsProven": true`;
function refuseIfWritesOff(o, flags, report) {
  if (!o.writesOff) return;
  if (flags.dry) { report.writesOff = true; return; }
  throw new Refused(writesOffMessage(o), "writes-off");
}

/**
 * Every version of the file committed in git at this path, newest first (at most 50): [{ sha, parsed }]. Only this
 * path counts (no --follow): a version under another name had another slug, and so belonged to another post.
 */
export function gitVersionsOf(file, rw = null) {
  const out = [];
  try {
    const shas = execFileSync("git", ["log", "--format=%H", "-n", "50", "--", basename(file)], { cwd: dirname(resolve(file)), encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean);
    for (const sha of shas) { const t = gitVersion(file, sha); if (t != null) out.push({ sha, parsed: rw ? rw(parseMirror(t), sha) : parseMirror(t) }); }
  } catch { /* not a git checkout */ }
  return out;
}

/**
 * The file's versions committed after baseRef on the first-parent history of HEAD (the branch being published), newest
 * first: [{ sha, parsed }]. With merge commits, a merged branch's own commits do not count, only what each merge put on
 * the branch; with rebase or fast-forward merges every commit of the pull request is on that line and counts. Empty
 * without git, when git cannot resolve baseRef, or when baseRef is not an ancestor of HEAD (rewritten history; review
 * R10 round 2, R2). Used only by `publish`, never by `draft` (a preview's range is its own unreviewed commits; R3), and
 * only by the drift check of a file that already owns its post (review R8 round 2, item 1), never to claim a post
 * (review R10 F6/F7).
 */
export function rangeVersionsOf(file, baseRef, rw = null) {
  const out = [];
  if (!safeRef(baseRef)) return out;
  const cwd = dirname(resolve(file));
  try { execFileSync("git", ["merge-base", "--is-ancestor", "--end-of-options", baseRef, "HEAD"], { cwd, stdio: "ignore" }); }
  catch { return out; }
  try {
    const shas = execFileSync("git", ["log", "--first-parent", "--format=%H", "-n", "200", "--end-of-options", `${baseRef}..HEAD`, "--", basename(file)], { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).split("\n").filter(Boolean);
    for (const sha of shas) { const t = gitVersion(file, sha); if (t != null) out.push({ sha, parsed: rw ? rw(parseMirror(t), sha) : parseMirror(t) }); }
  } catch { /* not a git checkout, or baseRef unknown */ }
  return out;
}

/** The file's own versions: this file, its previous version, and every version committed in git (newest first). */
export function versionsOf(file, parsed, base, rw = null) {
  return [parsed, ...(base ? [base] : []), ...gitVersionsOf(file, rw).map((v) => v.parsed)];
}

/**
 * Why a file without an id may not write to the published post that has its slug, or null (decision D77, review R8 F5,
 * narrowed after review R10 F6/F7). A new post published from a file leaves the file without an id (no write-back to the
 * repository). Such a file may later update that post only when the post's words still equal the file's PREVIOUS
 * version (--base / --base-ref: what the pull request started from, already on the default branch), or already equal
 * this version (a retried publish that landed; nothing is written then). Never any older version in git history: a pull
 * request could supply that proof itself (a first commit copying a public page, then a rewrite; R10 F6), and a path
 * reused for an unrelated article would match its removed predecessor (R10 F7). No other mirror file may claim the slug
 * or the post. Drift (SEO included) is left to writePlan, which compares against the same previous version or, once the
 * claim holds, a later version of the file on the published branch (rangeVersionsOf); that window never proves a claim.
 */
function claimProblem(o, file, dir, parsed, item, base) {
  const m = parsed.meta;
  for (const n of existsSync(dir) ? readdirSync(dir).filter((x) => x.endsWith(".md")) : []) {
    const p = join(dir, n);
    if (resolve(p) === resolve(file) || unsafePostFile(p, dir)) continue;
    const other = parseMirror(readFileSync(p, "utf8")).meta;
    if (other.slug === m.slug || (other.id != null && other.id !== "" && String(other.id) === String(item.id))) return `another mirror file (${n}) already stands for post "${m.slug}"`;
  }
  const live = stateOfItem(item, o.fields);
  if (sameState(live, stateOfFile(parsed))) return { matched: "this version" };
  const taken = `slug "${m.slug}" is already used by a published post, and this file has no id`;
  if (!base) return `${taken} and no previous version (--base or --base-ref): a new file cannot update a published post`;
  const b = base.meta;
  if (b.slug !== m.slug || !(b.id == null || b.id === "" || String(b.id) === String(item.id))) return `${taken}; its previous version is not a file for that post`;
  const content = (s) => diffState(live, s, CONTENT_PARTS).length === 0;
  if (content(stateOfFile(base)) || content(stateOfFile(parsed))) return { matched: content(stateOfFile(base)) ? "previous version" : "this version (content)" };
  return `${taken}: the live post equals neither this file nor its previous version, so the mirror cannot show it made that post (it was edited in the CMS, or it belongs to someone else); export it to get its file`;
}

/** Record an id-less claim in the report; it is high-risk, since validate (no network) cannot see it coming. */
function claimed(report, item, claim) {
  report.claimedBySlug = { id: item.id, matched: claim.matched };
  report.highRisk = [...(report.highRisk || []), `updates the published post "${item.slug}" (${item.id}) found by its slug: the file has no id; export the post (or add its id) to tie the file to it`];
}

// Which CMS post a file may write to. A file with an id: only that published post, with the same slug, and only with
// its previous version at hand (to see edits made in the CMS). A new file: only a slug nobody uses, or an unpublished
// draft this mirror made from this file (a re-run), or the published post this file made (see claimProblem).
// Scheduled, unpublished and trashed posts are never touched.
async function loadTarget(api, o, parsed, report, versions, file, dir) {
  const m = parsed.meta;
  if (m.id != null && m.id !== "") {
    if (!report.base) throw new Refused(`${m.slug}: a file with an id needs its previous version (--base or --base-ref), so edits made in the CMS are not overwritten`, "no-base");
    const got = await api.get(o.collection, String(m.id));
    if (!got) throw new Refused(`post ${m.id} (${m.slug}) is not in the CMS: deleted or in the trash`, "no-post");
    if (got.item.slug !== m.slug) throw new Refused(`post ${m.id} is "${got.item.slug}" in the CMS but the file says "${m.slug}": the file does not belong to that post`, "other-post");
    if (got.item.deletedAt) throw new Refused(`post ${m.slug} is in the trash`, "not-published");
    if (got.item.status !== "published") throw new Refused(`post ${m.slug} is ${got.item.status} in the CMS; the mirror only updates published posts (it was taken down or scheduled there)`, "not-published");
    return got;
  }
  const got = await api.get(o.collection, String(m.slug));
  if (!got) return null;
  const it = got.item;
  if (it.status === "published" && !it.deletedAt && it.slug === m.slug) {
    const claim = claimProblem(o, file, dir, parsed, it, report.base);
    if (typeof claim === "string") throw new Refused(claim, "slug-taken");
    claimed(report, it, claim);
    return got;
  }
  if (it.status !== "draft" || it.publishedAt || it.liveRevisionId || it.deletedAt) throw new Refused(`slug "${m.slug}" is already used by a ${it.status} post`, "slug-taken");
  const data = it.draftRevisionId ? (await api.compare(o.collection, it.id))?.draft : it.data;
  if (!versions.some((v) => draftMatches(data, { coverPrefix: o.media?.cover?.prefix, version: v, fields: o.fields, slug: m.slug }))) throw new Refused(`an unpublished draft with slug "${m.slug}" already exists and was not made from this file; pick another slug or remove that draft in the CMS`, "foreign-draft");
  report.reusedDraft = it.id;
  return got;
}

/** true when a pending draft is neither "no change" nor one of this file's versions: someone else's. */
function foreignDraft(o, item, draft, versions) {
  return ![null, ...versions].some((v) => draftMatches(draft, { coverPrefix: o.media?.cover?.prefix, base: item.data || {}, version: v, fields: o.fields, slug: item.slug }));
}

// Re-read the draft right before publishing: a draft saved by someone else after ours would go live with it. This
// narrows the window to one round trip (EmDash 0.1.0's publish takes no revision token).
async function confirmDraft(api, o, id, parsed) {
  const now = (await api.get(o.collection, id))?.item;
  const pending = now?.draftRevisionId && now.draftRevisionId !== now.liveRevisionId;
  const data = pending ? (await api.compare(o.collection, id))?.draft : now?.data;
  if (!now || !draftMatches(data, { coverPrefix: o.media?.cover?.prefix, base: now.data || {}, version: parsed, fields: o.fields, slug: parsed.meta.slug })) {
    throw new Refused(`the CMS draft of "${parsed.meta.slug}" is not the file any more (someone saved a draft after ours); nothing was published. Check the CMS, then run the publish again`, "draft-changed");
  }
}

async function saveDraft(api, o, parsed, report, file, { dir, added = [], baseRef = null, rw = null, forPublish = false, allowDateStamp = false } = {}) {
  const head = stateOfFile(parsed);
  const versions = versionsOf(file, parsed, report.base, rw);
  let got = await loadTarget(api, o, parsed, report, versions, file, dir);
  await checkAdded(api, o, got?.item, parsed, added);
  if (!got) {
    // --dry writes nothing, a new post included (before, a dry run still created its draft).
    if (report.dry) { report.draftSaved = false; report.wouldCreate = true; return { item: { id: null, slug: parsed.meta.slug, status: null }, head, changes: diffState(null, head), pendingIsHead: false }; }
    const created = await api.createDraft(o.collection, { slug: parsed.meta.slug, data: draftData(parsed, o.fields) });
    report.created = created.item.id;
    report.draftSaved = true;
    return { item: created.item, head, changes: diffState(null, head), pendingIsHead: false };
  }
  const item = got.item;
  const live = stateOfItem(item, o.fields);
  const base = report.base ? stateOfFile(report.base) : null;
  const hasPending = !!item.draftRevisionId && item.draftRevisionId !== item.liveRevisionId;
  const pendingData = hasPending ? (await api.compare(o.collection, item.id))?.draft || {} : null;
  const foreign = item.status === "published" && hasPending ? foreignDraft(o, item, pendingData, versions) : false;
  // A file that owns its post (an id, or a claim the previous version or this version proved) may find the live post at a
  // later version of itself on this branch: a red run published it but the caller's base did not move.
  const owned = (parsed.meta.id != null && parsed.meta.id !== "") || !!report.claimedBySlug;
  const between = owned && base ? rangeVersionsOf(file, baseRef, rw).map((v) => ({ sha: v.sha, state: stateOfFile(v.parsed) })) : [];
  const plan = writePlan({ live, base, foreignDraft: foreign, head, between });
  report.plan = { ok: plan.ok, reason: plan.reason, changes: plan.changes };
  if (plan.matched) {
    report.liveMatchedVersion = plan.matched;
    report.highRisk = [...(report.highRisk || []), `the live post equals the file at ${plan.matched.slice(0, 12)}, not at --base-ref ${String(baseRef).slice(0, 12)}: a publish run that went red left the published point behind; this publish treats ${plan.matched.slice(0, 12)} as the previous version`];
  }
  if (!plan.ok) throw new Refused(plan.reason, plan.refusal || (foreign ? "foreign-draft" : "live-changed"));
  // Only the current file may go live. A pending draft equal to an older version of the file (a publish that failed
  // before a revert, say) may be overwritten, never published: it is replaced by the current file first, also when
  // only the SEO fields changed.
  const pendingIsHead = hasPending && draftMatches(pendingData, { coverPrefix: o.media?.cover?.prefix, base: item.data || {}, version: parsed, fields: o.fields, slug: item.slug });
  const content = plan.changes.filter((c) => ["title", "excerpt", "body", "image"].includes(c));
  const needDraft = !pendingIsHead && (content.length > 0 || (hasPending && plan.changes.length > 0));
  // T57: this run will call EmDash's publish on a live post (publishCmd publishes exactly when a draft is saved or the pending
  // draft is the file). 0.1.0's publish sets published_at = COALESCE(published_at, now), and no REST route can set it
  // (contentUpdateBody has no publishedAt; it is a system column): a post that is live with NO date would get the publish time
  // as its date (datePublished, RSS item, home-page order), and nothing here could put it back. Refused before any write.
  if (forPublish && item.status === "published" && (needDraft || pendingIsHead)) {
    report.publishedAtBefore = item.publishedAt ?? null;
    if (!item.publishedAt) {
      if (!allowDateStamp) throw new Refused(`post "${item.slug}" is live with no published date (published_at is null in the CMS). EmDash 0.1.0's publish would stamp the publish time as its published date (datePublished, RSS pubDate, home-page order), and the API has no way to set or restore a date. Nothing was sent. The date has to be set in the CMS database first (no API route sets it), or a person accepts the stamp with --allow-date-stamp`, "no-published-at");
      report.dateStamp = true;
      report.highRisk = [...(report.highRisk || []), `--allow-date-stamp: "${item.slug}" has no published date; this publish stamps the publish time as its published date`];
    }
  }
  if (!needDraft) { report.draftSaved = false; report.draftReason = pendingIsHead ? "the CMS draft already matches the file" : "no content change"; return { item, head, changes: plan.changes, pendingIsHead }; }
  if (hasPending && !content.length) report.draftReason = "a pending draft of an older version was replaced by the current file";
  report.guard = await writeGuard(api, o, item);
  if (report.dry) { report.draftSaved = false; return { item, head, changes: plan.changes, pendingIsHead }; }
  await api.saveDraft(o.collection, item.id, { data: draftData(parsed, o.fields, { previous: item.data?.[o.fields.body] }), _rev: got._rev });
  // The live post must not have moved; the draft must exist.
  const after = (await api.get(o.collection, item.id)).item;
  if (item.status === "published") {
    const moved = diffState(live, stateOfItem(after, o.fields), head.image ? ["slug", "title", "excerpt", "body", "image"] : ["slug", "title", "excerpt", "body"]);
    if (moved.length) { const e = new Error(`DANGER: saving a draft changed the live post (${moved.join(", ")}); restore it from the previous mirror file`); e.exit = 2; throw e; }
    if (!after.draftRevisionId) { const e = new Error("the draft save left no draft revision"); e.exit = 2; throw e; }
  }
  report.draftSaved = true;
  return { item: after, head, changes: plan.changes, pendingIsHead: false };
}

function readFile(flags) {
  const file = String(flags.file || "");
  const dir = flags.dir ? String(flags.dir) : dirname(file);
  if (file) checkFolder(dir);
  const bad = file ? unsafePostFile(file, dir) : null;
  if (bad) throw new Refused(bad, "unsafe-file");
  if (!file || !existsSync(file)) throw new Error("--file <mirror file> is required");
  const parsed = parseMirror(readFileSync(file, "utf8"));
  return { file, dir, parsed };
}

/**
 * Read-only keys the file added (absent in its previous version; validateFile lets them through) must equal the CMS
 * post, checked before any write. Categories and tags are read the way export reads them.
 */
async function checkAdded(api, o, item, parsed, added) {
  if (!added?.length) return;
  if (!item) throw new Refused(`${parsed.meta.slug}: read-only ${added.join(", ")} added, but no CMS post has this slug`, "read-only-mismatch");
  const terms = {};
  for (const [key, tax] of [["categories", "category"], ["tags", "tag"]]) {
    if (!added.includes(key)) continue;
    try { terms[key] = o.taxonomies.includes(tax) ? (await api.terms(o.collection, item.id, tax)).map((x) => x.slug) : []; }
    catch { terms[key] = []; }
  }
  const cms = readOnlyOf(item, { fields: o.fields, ...terms });
  const bad = added.filter((k) => JSON.stringify(parsed.meta[k] ?? null) !== JSON.stringify(cms[k] ?? null));
  if (bad.length) throw new Refused(`${parsed.meta.slug}: read-only ${bad.map((k) => `${k} ${JSON.stringify(parsed.meta[k])} (CMS: ${JSON.stringify(cms[k] ?? null)})`).join(", ")} added to the file but not what the CMS has; a read-only key may only be added with the CMS's own value`, "read-only-mismatch");
}

function checkFile(file, parsed, base, o) {
  const v = validateFile(parsed, { file, base, slugPattern: o.slugPattern, coverPrefix: o.media?.cover?.prefix });
  if (v.errors.length) { const e = new Error(`invalid mirror file: ${v.errors.join("; ")}`); e.report = v; throw e; }
  return v;
}

/**
 * Local images (src/cms/media.mjs), after the writes-off check and before any post request: every image under the media
 * prefix is checked, uploaded or found by its content hash, and read back; the body is rewritten to the CMS URLs. The
 * previous version (report.base) and the git versions get the same rewrite without uploads, so the comparisons with the
 * live post see CMS URLs on both sides. Returns { parsed, rw } (unchanged and null when the settings set no media folder).
 */
async function withMedia(api, o, parsed, report, flags, file) {
  if (!o.media) return { parsed, rw: null };
  checkFolder(o.media.dir);
  const prev = report.base;
  const prevHasImages = !!prev && (mediaRefsOf(prev.body, o.media.prefix).images.length > 0 || !!coverRefOf(prev, o.media));
  // L1 (R17): the URLs the live post already uses win over another item with the same bytes (best effort: a post that
  // is not there yet, or cannot be read here, simply has none; loadTarget reads it again with all its rules).
  let preferSet = null;
  const prefer = async () => {
    try { const got = await api.get(o.collection, String(parsed.meta.id != null && parsed.meta.id !== "" ? parsed.meta.id : parsed.meta.slug)); if (got?.item && !got.item.deletedAt) preferSet = mediaUrlsIn(got.item.data); } catch { /* none */ }
    return preferSet;
  };
  const m = await prepareMedia({ api, parsed, media: o.media, dry: !!flags.dry, prefer });
  if (m.images.length) {
    report.media = m.images.map(({ url, file: rel, bytes, type, hash, reused, uploaded, deduplicated, wouldUpload, mediaId, cmsUrl, verified }) => ({ url, file: rel, bytes, type, hash, reused, uploaded, ...(deduplicated ? { deduplicated } : {}), ...(wouldUpload ? { wouldUpload } : {}), mediaId: mediaId ?? null, cmsUrl: cmsUrl ?? null, ...(verified ? { verified } : {}) }));
    report.mediaUploaded = m.images.filter((x) => x.uploaded).length;
    report.mediaReused = m.images.filter((x) => x.reused || x.deduplicated).length;
  }
  const index = m.index || (prevHasImages ? await mediaIndex(api, { prefer: await prefer() }) : null);
  if (!index) return { parsed: m.parsed, rw: null };
  const ref = flags.base ? null : flags["base-ref"] ? String(flags["base-ref"]) : null;
  if (prev) report.base = rewriteVersion(prev, { media: o.media, index, ref });
  return { parsed: m.parsed, rw: (p, sha) => rewriteVersion(p, { media: o.media, index, ref: sha }) };
}

export async function draftCmd(flags, { fetch: f = globalThis.fetch } = {}) {
  const o = options(flags);
  const { file, dir, parsed } = readFile(flags);
  const base = baseOf(file, flags);
  const v = checkFile(file, parsed, base, o);
  const api = client(flags, f);
  const report = { action: "draft", file, slug: parsed.meta.slug, dry: !!flags.dry, base, highRisk: v.highRisk, warnings: v.warnings };
  refuseIfWritesOff(o, flags, report);
  const m = await withMedia(api, o, parsed, report, flags, file);
  // No drift window for a preview: its range is the pull request's own, unreviewed commits (review R10 round 2, R3).
  const { item } = await saveDraft(api, o, m.parsed, report, file, { dir, added: v.addedReadOnly, rw: m.rw });
  delete report.base;
  report.id = item.id;
  report.liveUrl = item.status === "published" ? pageUrl(api.base, o.urlPattern, item.slug) : null;
  if (!flags.dry && flags.preview !== "false") {
    try {
      const p = await api.previewUrl(o.collection, item.slug || item.id, { pathPattern: o.urlPattern.replace("{slug}", "{id}"), expiresIn: String(flags["preview-expires"] || "1d") });
      report.previewUrl = new URL(p.url, api.base).toString();
      report.previewExpiresAt = p.expiresAt;
    } catch (e) { report.previewUrl = null; report.previewError = e.code || e.message; }
  }
  report.calls = api.calls;
  out(report);
  return 0;
}

export async function publishCmd(flags, { fetch: f = globalThis.fetch } = {}) {
  const o = options(flags);
  const { file, dir, parsed } = readFile(flags);
  const base = baseOf(file, flags);
  const v = checkFile(file, parsed, base, o);
  const api = client(flags, f);
  const report = { action: "publish", file, slug: parsed.meta.slug, dry: !!flags.dry, base, highRisk: v.highRisk, warnings: v.warnings };
  refuseIfWritesOff(o, flags, report);
  // The file as written stays the source for --write-back; the CMS gets the body with the CMS media URLs.
  const m = await withMedia(api, o, parsed, report, flags, file);
  const sent = m.parsed;
  const { item, head, changes, pendingIsHead } = await saveDraft(api, o, sent, report, file, { dir, added: v.addedReadOnly, baseRef: flags.base ? null : flags["base-ref"] && String(flags["base-ref"]), rw: m.rw, forPublish: true, allowDateStamp: !!flags["allow-date-stamp"] });
  delete report.base;
  report.id = item.id;
  report.changes = changes;
  if (flags.dry) { report.calls = api.calls; out(report); return 0; }
  if (!changes.length && item.status === "published") { report.published = false; report.reason = "the CMS already matches the file"; }
  else {
    const needsPublish = item.status !== "published" || report.draftSaved || pendingIsHead;
    if (needsPublish) { await confirmDraft(api, o, item.id, sent); await api.publish(o.collection, item.id); report.published = true; }
    if (head.seo && "seo" in item) {
      const now = await api.get(o.collection, item.id);
      if (JSON.stringify(stateOfItem(now.item, o.fields).seo) !== JSON.stringify(head.seo)) {
        await api.setSeo(o.collection, item.id, { seo: seoPayload(parsed), _rev: now._rev });
        report.seoSet = true;
      }
    }
  }
  const final = await api.get(o.collection, item.id);
  const left = diffState(stateOfItem(final.item, o.fields), head, [...(head.seo && "seo" in final.item ? ["slug", "title", "excerpt", "body", "seo"] : ["slug", "title", "excerpt", "body"]), ...(head.image ? ["image"] : [])]);
  report.verified = left.length === 0;
  if (left.length) report.mismatch = left;
  report.status = final.item.status;
  report.liveUrl = pageUrl(api.base, o.urlPattern, final.item.slug);
  // T57: a post that was live with a date keeps it. Publish never moves it in EmDash 0.1.0 (COALESCE); this read-back proves it
  // for the CMS the run really talked to (an upgrade that changes publish would be caught here, after one post, exit 2).
  if (report.publishedAtBefore) {
    report.publishedAtAfter = final.item.publishedAt ?? null;
    report.datePreserved = report.publishedAtAfter === report.publishedAtBefore;
    if (!report.datePreserved) { const e = new Error(`DANGER: publishing "${final.item.slug}" changed its published date from ${report.publishedAtBefore} to ${report.publishedAtAfter}; datePublished and the RSS item moved. Set the date back in the CMS`); e.exit = 2; throw e; }
  }
  if (flags["write-back"] && report.verified) {
    const meta = { ...parsed.meta, id: final.item.id, status: final.item.status, publishedAt: final.item.publishedAt ?? null, baseRev: final._rev ?? null };
    writeFileSync(file, stringifyMirror(meta, parsed.body));
    report.wroteBack = ["id", "status", "publishedAt", "baseRev"];
  }
  report.calls = api.calls;
  out(report);
  return report.verified ? 0 : 2;
}

// ------------------------------------------------------------------------------------------------ discard

// EmDash 0.1.0: POST /_emdash/api/content/{collection}/{id}/discard-draft clears the entry's draft revision pointer and
// nothing else (the row already holds the published version; the revision itself stays in the history). It takes no
// _rev, so the draft is read again just before the call. See src/cms/emdash.mjs.
export async function discardCmd(flags, { fetch: f = globalThis.fetch } = {}) {
  const o = options(flags);
  const { file, dir, parsed } = readFile(flags);
  const base = baseOf(file, flags);
  const v = checkFile(file, parsed, base, o);
  const api = client(flags, f);
  const m = parsed.meta;
  const report = { action: "discard", file, slug: m.slug, dry: !!flags.dry, discarded: false };
  refuseIfWritesOff(o, flags, report);
  const keep = String(flags["keep-refs"] || "").split(",").map((s) => s.trim()).filter(Boolean);
  const got = await api.get(o.collection, String(m.id != null && m.id !== "" ? m.id : m.slug));
  const nothing = (reason) => { report.refusal = "no-draft"; report.reason = reason; report.calls = api.calls; out(report); return 4; };
  if (!got || got.item.deletedAt) return nothing("no CMS post for this file: nothing to discard");
  const item = got.item;
  if (item.slug !== m.slug) throw new Refused(`post ${m.id} is "${item.slug}" in the CMS but the file says "${m.slug}": the file does not belong to that post`, "other-post");
  report.id = item.id;
  // Only drafts on live posts: an unpublished post made from a new file is the post itself, and removing it would delete it.
  if (item.status !== "published") throw new Refused(`post ${m.slug} is ${item.status} in the CMS: discard only removes a pending draft from a published post; an unpublished post stays (delete it in the CMS admin if it is not wanted)`, "not-published");
  // No draft: nothing to do and nothing written, whoever the post belongs to (a closed stale pull request; review R10 F4).
  const hasPending = !!item.draftRevisionId && item.draftRevisionId !== item.liveRevisionId;
  if (!hasPending) return nothing("the post has no pending draft: nothing to discard");
  // A person scheduled the draft in the admin: that is a decision about it, never dropped by a job (review R10 F2).
  if (item.scheduledAt) throw new Refused(`the draft of "${m.slug}" is scheduled to publish at ${item.scheduledAt}: a person scheduled it in the CMS admin, so it is left in place; unschedule it there first if it should go`, "scheduled");
  // The live post must still be the version the draft was made against: without it at hand, "changed under it" cannot be seen.
  if (!base) throw new Refused(`${m.slug}: discard needs the file's previous version (--base or --base-ref, the pull request's base), so a live post changed in the meantime is not mistaken for the mirror's`, "no-base");
  if (m.id == null || m.id === "") {
    const claim = claimProblem(o, file, dir, parsed, item, base);
    if (typeof claim === "string") throw new Refused(claim, "slug-taken");
    report.claimedBySlug = { id: item.id, matched: claim.matched };
  }
  await checkAdded(api, o, item, parsed, v.addedReadOnly);
  const draft = (await api.compare(o.collection, item.id))?.draft || {};
  // Ours means: exactly what draft would save from THIS file (the closed pull request's head), or no edit at all. Not an
  // older push of the pull request or any other version in history (review R10 F5). EmDash 0.1.0 keeps nothing on a
  // revision that could name the pull request that made it (see docs/cms-mirror.md, "Discard").
  const isOurs = (d) => [parsed, null].some((ver) => draftMatches(d, { coverPrefix: o.media?.cover?.prefix, base: item.data || {}, version: ver, fields: o.fields, slug: item.slug }));
  if (!isOurs(draft)) throw new Refused(`the pending draft of "${m.slug}" is not this file (the closed pull request's head): someone else's work, or an earlier push of it, left in place; check it in the CMS admin`, "foreign-draft");
  // Refs that must keep their preview (other open pull requests' heads, e.g. a parent this one was stacked on).
  for (const ref of keep) {
    const t = gitVersion(file, ref);
    if (t != null && !draftMatches(draft, { coverPrefix: o.media?.cover?.prefix, base: item.data || {}, version: null, fields: o.fields, slug: item.slug }) && draftMatches(draft, { coverPrefix: o.media?.cover?.prefix, base: item.data || {}, version: parseMirror(t), fields: o.fields, slug: item.slug }))
      throw new Refused(`the pending draft of "${m.slug}" is also the file at ${ref} (--keep-refs: another open pull request's preview), so it is left in place`, "kept-ref");
  }
  const live = stateOfItem(item, o.fields);
  const was = stateOfFile(base);
  const drift = diffState(live, was, partsFor(live, was));
  if (drift.length) throw new Refused(`the live post "${m.slug}" changed since the file's previous version (${drift.join(", ")} differ): the draft was left in place; check the CMS and export again`, "live-changed");
  report.guard = await writeGuard(api, o, item);
  report.draftRevision = item.draftRevisionId;
  if (flags.dry) { report.wouldDiscard = true; report.calls = api.calls; out(report); return 0; }
  // Re-read just before the call. Every save bumps the post's version and so its _rev, including the admin editor's
  // autosave, which rewrites the draft revision in place under the same id (EmDash 0.1.0 emdash-runtime.ts:1484-1486;
  // review R10 F1). Without a _rev, the draft's words are compared again.
  const again = await api.get(o.collection, item.id);
  const now = again?.item;
  const changed = !now || now.draftRevisionId !== item.draftRevisionId || now.scheduledAt || diffState(live, stateOfItem(now, o.fields)).length
    || (got._rev || again._rev ? got._rev !== again._rev : !isOurs((await api.compare(o.collection, item.id))?.draft || {}));
  if (changed) throw new Refused(`the post "${m.slug}" changed while checking (a save, an autosave in the admin, or another edit); nothing was discarded; run discard again`, "draft-changed");
  await api.discardDraft(o.collection, item.id);
  const after = (await api.get(o.collection, item.id))?.item;
  const moved = after ? diffState(live, stateOfItem(after, o.fields)) : ["post"];
  if (moved.length || after.status !== "published") { const e = new Error(`DANGER: discarding the draft changed the live post (${moved.join(", ") || after.status}); restore it from the previous mirror file`); e.exit = 2; throw e; }
  if (after.draftRevisionId && after.draftRevisionId !== after.liveRevisionId) { const e = new Error("the discard left a pending draft"); e.exit = 2; throw e; }
  report.discarded = true;
  report.liveUrl = pageUrl(api.base, o.urlPattern, after.slug);
  report.calls = api.calls;
  out(report);
  return 0;
}

// ------------------------------------------------------------------------------------------------ preview-check

async function pageFacts(f, url) {
  try {
    const res = await f(url, { headers: { "user-agent": "seo-autopilot-cms-mirror" }, redirect: "manual" });
    const html = await res.text();
    return { status: res.status, words: countWords(visibleText(mainScope(html))) };
  } catch (e) { return { status: 0, error: e.message }; }
}

export async function previewCheckCmd(flags, { fetch: f = globalThis.fetch } = {}) {
  const o = options(flags);
  const title = String(flags.title || "");
  const slug = String(flags.slug || "");
  if (!title || !slug) throw new Error("--title and --slug are required (the throwaway draft)");
  if (!o.slugPattern.test(slug)) throw new Error(`--slug must match ${o.slugPattern}`);
  const api = client(flags, f);
  const report = { action: "preview-check", slug, checks: {} };
  const n = Number(flags.check ?? 3);

  // 1. What the token can see about the collection.
  report.schema = await revisionsSupported(api, o.collection);
  const published = await api.list(o.collection, { status: "published", all: false, limit: Math.max(n, 1) });
  report.seoEnabled = published.length ? "seo" in published[0] : null;

  // 2. Existing pages before.
  const sample = published.filter((p) => p.slug !== slug).slice(0, n).map((p) => pageUrl(api.base, o.urlPattern, p.slug));
  const before = {};
  for (const u of sample) before[u] = await pageFacts(f, u);

  // 3. The throwaway draft: reuse it on a re-run, never touch a live post.
  let got = await api.get(o.collection, slug);
  if (got && got.item.status !== "draft") throw new Refused(`slug "${slug}" belongs to a ${got.item.status} post; pick another throwaway slug`);
  const body = String(flags.body || `${title}. This draft checks that drafts stay private and that preview links work. It must never be published.`);
  const data = { [o.fields.title]: title, [o.fields.body]: fromMarkdown(body) };
  if (!got) { const c = await api.createDraft(o.collection, { slug, data }); got = await api.get(o.collection, c.item.id); report.created = true; }
  else report.created = false;
  const id = got.item.id;
  report.id = id;

  // 4. Revisions probe on the draft only: a data save must create a draft revision and leave the row's data alone.
  const beforeRow = stateOfItem(got.item, o.fields);
  await api.saveDraft(o.collection, id, { data: { ...data, [o.fields.body]: fromMarkdown(body + " (revision probe)") }, _rev: got._rev });
  const probed = (await api.get(o.collection, id)).item;
  report.revisionsProbe = { draftRevisionCreated: !!probed.draftRevisionId, rowDataUnchanged: diffState(beforeRow, stateOfItem(probed, o.fields), ["title", "body"]).length === 0 };
  report.revisions = report.revisionsProbe.draftRevisionCreated && report.revisionsProbe.rowDataUnchanged;
  report.checks.statusStillDraft = probed.status === "draft";

  // 5. Preview link.
  try {
    const p = await api.previewUrl(o.collection, slug, { pathPattern: o.urlPattern.replace("{slug}", "{id}"), expiresIn: "1h" });
    const purl = new URL(p.url, api.base).toString();
    const r = await f(purl, { headers: { "user-agent": "seo-autopilot-cms-mirror" } });
    const html = await r.text();
    report.preview = { ok: r.status === 200 && html.includes(title), status: r.status, showsTitle: html.includes(title), showsProbe: html.includes("revision probe") };
  } catch (e) { report.preview = { ok: false, error: e.code || e.message }; }

  // 6. The public cannot see it.
  const publicUrl = pageUrl(api.base, o.urlPattern, slug);
  const pub = await pageFacts(f, publicUrl);
  report.checks.publicUrlHidden = pub.status === 404 || pub.status === 410;
  report.publicStatus = pub.status;
  for (const [name, path] of [["sitemap", o.sitemap || "/sitemap.xml"], ["rss", o.rss || "/rss.xml"]]) {
    if (path === "false") continue;
    try {
      const r = await f(new URL(String(path), api.base).toString(), { headers: { "user-agent": "seo-autopilot-cms-mirror" } });
      const xml = await r.text();
      report.checks[`notIn_${name}`] = r.ok && !xml.includes(slug) && !xml.includes(encodeURIComponent(slug));
    } catch { report.checks[`notIn_${name}`] = false; }
  }

  // 7. Existing pages after: same status and word count.
  report.existingPages = [];
  for (const u of sample) {
    const a = await pageFacts(f, u);
    report.existingPages.push({ url: u, before: before[u], after: a, unchanged: a.status === before[u].status && a.words === before[u].words });
  }
  report.checks.existingPagesUnchanged = report.existingPages.every((p) => p.unchanged);
  report.ok = Object.values(report.checks).every(Boolean);
  report.calls = api.calls;
  out(report);
  return report.ok ? 0 : 1;
}

export async function schemaCmd(flags, { fetch: f = globalThis.fetch } = {}) {
  const o = options(flags);
  const api = client(flags, f);
  const report = { collection: o.collection };
  try { const s = await api.schema(o.collection); const col = s?.item || s?.collection || s; report.schemaReadable = true; report.supports = col?.supports ?? null; }
  catch (e) { report.schemaReadable = false; report.schemaError = `${e.status || ""} ${e.code || e.message}`.trim(); }
  const one = await api.list(o.collection, { status: "published", all: false, limit: 1 });
  report.seoEnabled = one.length ? "seo" in one[0] : null;
  report.revisions = report.supports ? report.supports.includes("revisions") : null;
  report.calls = api.calls;
  out(report);
  return 0;
}

/**
 * `cms media-refs --file <f> [--settings <s>]`: the local image references of one file exactly as draft and publish read
 * them (mediaRefsOf: whole-line images under the media prefix, plus "stray" uses of the prefix that would be refused).
 * No network, no token, nothing written: a caller that checks images with its own rules can compare its list with this
 * one and refuse when they differ (one parser for both sides).
 */
export async function mediaRefsCmd(flags) {
  const o = options(flags);
  const { file, parsed } = readFile(flags);
  const prefix = o.media?.prefix || DEFAULT_PREFIX;
  const refs = mediaRefsOf(parsed.body, prefix);
  out({ action: "media-refs", file, slug: parsed.meta.slug ?? null, prefix, images: [...new Set(refs.images)], stray: refs.stray });
  return 0;
}

export async function cms({ flags = {}, positional = [] } = {}, deps = {}) {
  const sub = positional[0];
  if (cmsTypeOf(flags) === "wordpress") return wordpressCms(sub, flags, deps);
  const run = { export: exportCmd, validate: validateCmd, draft: draftCmd, publish: publishCmd, discard: discardCmd, "preview-check": previewCheckCmd, schema: schemaCmd, "media-refs": mediaRefsCmd }[sub];
  if (!run) throw new Error("usage: cms export|validate|draft|publish|discard|preview-check|schema|media-refs (see docs/cms-mirror.md)");
  try { return await run(flags, deps); }
  catch (e) {
    if (e instanceof Refused || e.exit) { out({ action: sub, refused: e instanceof Refused || (e instanceof MediaError && e.exit === 3), ...(e.refusal ? { refusal: e.refusal } : {}), error: e.message }); return e.exit || 3; }
    if (e.report) { out({ action: sub, error: e.message, ...e.report }); return 1; }
    if (e instanceof EmDashError) { out({ action: sub, error: e.message, status: e.status, code: e.code }); return 1; }
    throw e;
  }
}

// ------------------------------------------------------------------------------------------------ WordPress
//
// A site whose settings file says "type": "wordpress" (or --cms wordpress) uses these instead of the EmDash commands.
// Read commands (no credentials): export, inspect (alias schema), post, and the offline validate and media-refs.
// Write commands (draft, publish, unpublish; revisions reads with credentials) are OFF unless the settings file says
// "writes": true (a boolean, in the file only: no flag or environment variable turns writes on). While off, every write
// command refuses before any request (exit 3, refusal "wordpress-writes-off"). Connection: the wp-json root from --url, the
// settings file's "url", or WORDPRESS_URL; credentials (writes) from WORDPRESS_USER and WORDPRESS_APP_PASSWORD only.

export const WORDPRESS_WRITES_OFF = "WordPress writes are not enabled (the settings file needs \"writes\": true, and WORDPRESS_USER + WORDPRESS_APP_PASSWORD hold an Application Password)";

/** "wordpress" when --cms or the settings file's "type" says so; otherwise null (the EmDash commands, unchanged). */
export function cmsTypeOf(flags) {
  if (flags.cms != null) return String(flags.cms).toLowerCase() === "wordpress" ? "wordpress" : null;
  if (!flags.settings) return null;
  try { return String(JSON.parse(readFileSync(String(flags.settings), "utf8")).type || "").toLowerCase() === "wordpress" ? "wordpress" : null; }
  catch { return null; } // an unreadable settings file fails in the EmDash path exactly as before
}

function wpSettings(flags) {
  const st = flags.settings ? JSON.parse(readFileSync(String(flags.settings), "utf8")) : {};
  const num = (flag, key) => { const v = flags[flag] ?? st[key]; return v == null || v === "" ? undefined : Number(v); };
  return { url: flags.url || st.url || process.env.WORDPRESS_URL, delayMs: num("delay-ms", "delayMs"), timeoutMs: num("timeout-ms", "timeoutMs"), maxBytes: num("max-bytes", "maxBytes"), perPage: num("per-page", "perPage"), maxPages: num("max-pages", "maxPages") };
}
function wpClient(flags, deps) {
  const s = wpSettings(flags);
  return createWordPressClient({ ...s, fetch: deps.fetch || globalThis.fetch, ...(deps.sleep ? { sleep: deps.sleep } : {}), ...(deps.minDelayMs != null ? { minDelayMs: deps.minDelayMs } : {}) });
}

async function wpTerms(api, report) {
  const maps = {};
  for (const [name, fn] of [["categories", api.categories], ["tags", api.tags]]) {
    try { const r = await fn(); maps[name] = new Map(r.items.map((t) => [t.id, t.slug])); report.taxonomies[name] = r.truncated ? "truncated" : "ok"; }
    catch (e) { maps[name] = new Map(); report.taxonomies[name] = e.status ? `HTTP ${e.status}` : "error"; }
  }
  return maps;
}

/** cms export (WordPress): every published post to <dir>/<slug>.md. Same file rules as the EmDash export. */
export async function wpExportCmd(flags, deps = {}) {
  const dir = String(flags.dir || "");
  if (!dir) throw new Error("--dir is required (the mirror folder)");
  checkFolder(dir);
  const api = wpClient(flags, deps);
  const listed = await api.listPosts();
  const report = { cms: "wordpress", api: api.base, listed: listed.items.length, total: listed.total, totalPages: listed.totalPages, truncated: listed.truncated, written: [], skipped: [], opaque: [], noYoast: [], featuredImage: {}, fieldsPresent: {}, taxonomies: {} };
  const terms = await wpTerms(api, report);
  if (!flags.dry) mkdirSync(dir, { recursive: true });
  const count = {};
  for (const post of listed.items) {
    const slug = post.slug;
    if (!slug) { report.skipped.push({ id: post.id, reason: "no slug" }); continue; }
    if (unsafeSlug(slug)) { report.skipped.push({ slug, id: post.id, reason: "the slug has path characters or starts with a dot; it cannot be a file name" }); continue; }
    if (listed.items.filter((p) => p.slug === slug).length > 1) { report.skipped.push({ slug, id: post.id, reason: "the same slug is used by more than one post" }); continue; }
    const target = resolve(dir, `${slug}.md`);
    if (dirname(target) !== resolve(dir)) { report.skipped.push({ slug, id: post.id, reason: "the file would be outside the mirror folder" }); continue; }
    if (unsafePostFile(target, dir)) { report.skipped.push({ slug, id: post.id, reason: unsafePostFile(target, dir) }); continue; }
    let media = null;
    if (post.featured_media && !post._embedded?.["wp:featuredmedia"]?.[0]?.source_url) { try { media = await api.media(post.featured_media); } catch { /* reported as the featured state */ } }
    let m;
    try { m = postToMirror(post, { ...terms, media }); }
    catch (e) { report.skipped.push({ slug, id: post.id, reason: `does not convert: ${e.message}` }); continue; }
    report.featuredImage[slug] = m.featured;
    if (!post.yoast_head_json) report.noYoast.push(slug);
    for (const [k, v] of Object.entries(m.meta)) if (v !== null && !(Array.isArray(v) && !v.length)) count[k] = (count[k] || 0) + 1;
    if (!m.roundTrip.ok) { report.skipped.push({ slug, id: post.id, reason: "does not convert back unchanged", blocks: m.roundTrip.differences }); continue; }
    if (m.opaque) report.opaque.push({ slug, blocks: m.opaque, why: [...new Set(m.problems.map((p) => p.reason))] });
    if (!flags.dry) writeFileSync(target, m.text);
    report.written.push(slug);
  }
  report.fieldsPresent = count;
  if (existsSync(dir)) {
    const have = new Set(listed.items.map((x) => x.slug));
    report.notInCms = readdirSync(dir).filter((n) => n.endsWith(".md")).map((n) => n.slice(0, -3)).filter((s) => !have.has(s));
  }
  report.calls = api.calls;
  out(report);
  return report.skipped.length || listed.truncated ? 1 : 0;
}

/** cms inspect (WordPress): what the public API offers (namespaces, Yoast, auth methods) and how many posts it lists. */
export async function wpInspectCmd(flags, deps = {}) {
  const api = wpClient(flags, deps);
  const idx = await api.index();
  const ns = Array.isArray(idx.namespaces) ? idx.namespaces : [];
  const one = await api.listPosts({ perPage: 1, maxPages: 1, fields: "id,slug,yoast_head_json" });
  const report = { cms: "wordpress", api: api.base, name: idx.name ?? null, home: idx.home ?? null, namespaces: ns, wpV2: ns.includes("wp/v2"), yoast: ns.includes("yoast/v1"), yoastHeadOnPosts: one.items.length ? !!one.items[0].yoast_head_json : null, authentication: Object.keys(idx.authentication || {}), posts: one.total, writes: WORDPRESS_WRITES_OFF, calls: api.calls };
  out(report);
  return 0;
}

/** cms post --id <n> | --slug <slug> (WordPress): one post as its mirror file would be, with the conversion report. */
export async function wpPostCmd(flags, deps = {}) {
  const api = wpClient(flags, deps);
  if (flags.id == null && flags.slug == null) throw new Error("give --id <post id> or --slug <slug, exactly as WordPress has it>");
  const post = flags.id != null ? await api.getPost(flags.id) : await api.getPostBySlug(String(flags.slug));
  if (!post) { out({ cms: "wordpress", action: "post", found: false, slug: String(flags.slug), calls: api.calls }); return 1; }
  let media = null;
  if (post.featured_media) { try { media = await api.media(post.featured_media); } catch { /* reported as the featured state */ } }
  const m = postToMirror(post, { media });
  out({ cms: "wordpress", action: "post", found: true, id: post.id, slug: post.slug, link: post.link ?? null, yoast: yoastOf(post), opaque: m.opaque, problems: m.problems, roundTrip: m.roundTrip, featured: m.featured, ...(flags.text ? { text: m.text } : {}), calls: api.calls });
  return m.roundTrip.ok ? 0 : 1;
}

// ------------------------------------------------------------------------------------------------ WordPress writes
//
// draft    a NEW file (no id) becomes an unpublished WordPress draft (created, or the draft this file made, updated). A live
//          post has no separate draft in WordPress (saving it changes the live page), so draft refuses one.
// publish  a new file: its draft is created or updated, read back, then published and read back again. A file with an id:
//          the live post is updated in place, only when it still equals the file's previous version (--base / --base-ref).
// unpublish  a live post back to draft (never deleted, never trashed), read back.
// Every write is read back at once (title, slug, status, a hash of the body's normalized blocks, featured image). There is
// no automatic retry: the first failed request stops the run and the report lists what was already written ("written").
// The body goes out as classic HTML (wp-html.mjs markdownToHtml, no block comments): the editor shows it as one Classic
// block. Media: local images (src/cms/media.mjs rules) are uploaded with the slug "<mediaSlugPrefix>-<sha1 hex of the bytes>",
// so the next run finds them by their bytes and never uploads them twice; each is read back and must hash to the file.
// SEO: the head fields are written only through "seoMeta" (settings: { "title": "<meta key>", "description": "<meta key>" },
// for a site whose REST API exposes those post meta keys). Without it the file's SEO keys must stay null (new post) or
// as in the previous version; a change is refused (seo-not-writable), never silently dropped.
// Categories and tags (new posts): existing terms by slug only; a slug the site does not have is refused, never created.

const WP_SEO_KEYS = ["seoTitle", "seoDescription", "seoImage", "canonical", "noIndex"];
const sha256 = (s) => `sha256:${createHash("sha256").update(String(s)).digest("hex")}`;
const bodyKey = (html) => JSON.stringify(blocksOf(String(html ?? "")));
/** A hash of the body's normalized blocks (whitespace, default block classes and entities do not count). */
export const wpBodyHash = (html) => sha256(bodyKey(html));
const gmtOf = (s) => (s ? (/[zZ]|[+-]\d\d:?\d\d$/.test(s) ? s : `${s}Z`) : null);

function wpWriteSettings(flags) {
  const st = flags.settings ? JSON.parse(readFileSync(String(flags.settings), "utf8")) : {};
  const seoMeta = st.seoMeta && typeof st.seoMeta === "object" ? st.seoMeta : null;
  const prefix = st.mediaSlugPrefix ?? "sha1";
  if (!/^[a-z][a-z0-9]{0,15}$/.test(String(prefix))) throw new Error(`mediaSlugPrefix "${prefix}" must be 1-16 lowercase letters or digits, starting with a letter`);
  return { st, writesOn: st.writes === true, seoMeta, mediaSlugPrefix: String(prefix) };
}

function wpWriterFor(flags, deps, writes) {
  const s = wpSettings(flags);
  const user = process.env.WORDPRESS_USER || "", password = process.env.WORDPRESS_APP_PASSWORD || "";
  if (!user || !password) throw new Refused("WORDPRESS_USER and WORDPRESS_APP_PASSWORD must both be set (an Application Password of the site's publishing user); nothing was sent", "wordpress-no-credentials");
  return createWordPressWriter({ url: s.url, user, password, writes, delayMs: s.delayMs, timeoutMs: s.timeoutMs, maxBytes: s.maxBytes, fetch: deps.fetch || globalThis.fetch, ...(deps.sleep ? { sleep: deps.sleep } : {}), ...(deps.minDelayMs != null ? { minDelayMs: deps.minDelayMs, delayMs: deps.minDelayMs } : {}) });
}

/** The media library seen by src/cms/media.mjs prepareMedia: items keyed by the content hash held in their slug. */
function wpMediaApi(api, prefix, written) {
  const re = new RegExp(`^${prefix}-([0-9a-f]{40})(?:-\\d+)?$`);
  const hashOf = (slug) => { const m = re.exec(String(slug || "")); return m ? `sha1:${m[1]}` : null; };
  const item = (m) => ({ id: m.id, contentHash: hashOf(m.slug), url: m.source_url, createdAt: gmtOf(m.date_gmt), alt: m.alt_text ?? null });
  return {
    hashOf,
    listMedia: async () => (await api.listMedia()).map(item),
    async uploadMedia({ filename, type, bytes }) {
      const hash = contentHash(bytes);
      const slug = `${prefix}-${hash.slice(5)}`;
      const m = await api.uploadMedia({ filename, type, bytes, slug, title: filename.replace(/\.[^.]+$/, "") });
      written.push({ what: "media", id: m.id, file: filename });
      // Read back the key: a slug WordPress did not keep would make the next run upload the same bytes again.
      if (hashOf(m.slug) !== hash) throw new MediaError(`WordPress stored ${filename} with the slug "${m.slug}", not "${slug}": the media library could not be searched by content hash. Nothing else was written.`, "media-slug-not-kept", 1);
      return { item: item(m) };
    },
    mediaFile: (url) => api.fetchFile(url),
  };
}

/** What a WordPress post (context edit) shows, in the forms the mirror can match: raw and rendered. */
function wpPostState(p) {
  return {
    id: p.id, slug: p.slug, status: p.status, author: p.author ?? null,
    titles: [p.title?.raw, p.title?.rendered != null ? textOf(p.title.rendered) : undefined].filter((x) => typeof x === "string"),
    excerpts: [p.excerpt?.raw ?? "", ...(p.excerpt?.rendered != null ? [textOf(p.excerpt.rendered)] : [])],
    bodies: [p.content?.raw, p.content?.rendered].filter((x) => typeof x === "string").map(bodyKey),
    image: p.featured_media || null,
  };
}
/** The same for a mirror file version (its body with CMS media URLs, its cover resolved to a media id when known). */
function wpFileState(parsed) {
  const html = markdownToHtml(parsed.body);
  return { slug: parsed.meta.slug ?? null, title: parsed.meta.title ?? "", excerpt: parsed.meta.excerpt ?? "", html, body: bodyKey(html), image: parsed.cover ? parsed.cover.id ?? null : undefined };
}
/** Which parts of a file version the post does not show: ["title", "body", ...]. The image counts only when the file manages one. */
function wpDiff(live, file) {
  const d = [];
  if (live.slug !== file.slug) d.push("slug");
  if (!live.titles.includes(file.title)) d.push("title");
  if (!live.excerpts.includes(file.excerpt)) d.push("excerpt");
  if (!live.bodies.includes(file.body)) d.push("body");
  if (file.image !== undefined && live.image !== file.image) d.push("image");
  return d;
}

/** SEO keys the file changes but this site cannot take over REST (no seoMeta for them). */
function seoNotWritable(parsed, base, seoMeta) {
  const writable = new Set([...(seoMeta?.title ? ["seoTitle"] : []), ...(seoMeta?.description ? ["seoDescription"] : [])]);
  const val = (meta, k) => (k === "noIndex" ? meta?.noIndex === true : meta?.[k] ?? null);
  return WP_SEO_KEYS.filter((k) => !writable.has(k) && JSON.stringify(val(parsed.meta, k)) !== JSON.stringify(base ? val(base.meta, k) : val({}, k)));
}

/** Read a post back after a write and say what differs from what was sent. */
async function wpReadBack(api, id, expect) {
  const p = await api.post(id);
  if (!p) return { post: null, problems: ["the post is not there"] };
  const problems = [];
  if (p.slug !== expect.slug) problems.push(`slug is "${p.slug}", not "${expect.slug}"`);
  if (expect.status && p.status !== expect.status) problems.push(`status is "${p.status}", not "${expect.status}"`);
  if (expect.title !== undefined && p.title?.raw !== expect.title) problems.push("title");
  if (expect.excerpt !== undefined && (p.excerpt?.raw ?? "") !== expect.excerpt) problems.push("excerpt");
  if (expect.html !== undefined && wpBodyHash(p.content?.raw) !== wpBodyHash(expect.html)) problems.push("content");
  if (expect.image !== undefined && (p.featured_media || null) !== expect.image) problems.push("featured image");
  if (expect.meta) for (const [k, v] of Object.entries(expect.meta)) if ((p.meta?.[k] ?? "") !== v) problems.push(`meta ${k}`);
  return { post: p, problems, contentHash: wpBodyHash(p.content?.raw), rawExact: expect.html !== undefined ? p.content?.raw === expect.html : null };
}

class WrittenButDifferent extends Error { constructor(msg, refusal = null) { super(msg); this.exit = 2; this.refusal = refusal; } }

/**
 * The user of the Application Password, with a role ceiling: users/me must return a capabilities object (context edit), and the user
 * must not be able to edit other users' posts (edit_others_posts: an Editor or Administrator). The mirror runs as an Author only.
 */
async function wpRoleCheck(api, report) {
  const me = await api.me();
  report.user = { id: me?.id ?? null, roles: Array.isArray(me?.roles) ? me.roles : null };
  const caps = me?.capabilities && typeof me.capabilities === "object" && !Array.isArray(me.capabilities) ? me.capabilities : null;
  if (!caps) throw new Refused("users/me returned no capabilities for the user of the Application Password, so its role cannot be checked; the mirror writes only as an Author (publish_posts, upload_files, and never edit_others_posts)", "wordpress-no-capability");
  if (caps.edit_others_posts) throw new Refused(`the user of the Application Password can edit other users' posts (edit_others_posts${report.user.roles ? `, roles ${report.user.roles.join(", ")}` : ""}); the mirror writes only as an Author: give it a user with the Author role`, "wordpress-role-too-high");
  // Review of #22 (C1): the capabilities alone can be shaped by a user_has_cap filter, and a multisite super admin may hold no site
  // role at all. The user GO step (a) makes has exactly the role "author"; anything else (missing roles included) is refused.
  if (!(report.user.roles && report.user.roles.length === 1 && report.user.roles[0] === "author")) throw new Refused(`the user of the Application Password has the roles ${report.user.roles ? JSON.stringify(report.user.roles) : "(none returned by users/me)"}, not exactly ["author"]; the mirror writes only as an Author: give it a user with the Author role and no other`, "wordpress-role-not-author");
  return { me, caps };
}

/** A post WordPress shows, or will show at its date: "future" is a publish that WordPress scheduled (a post date ahead of now). */
const wpLiveish = (status) => status === "publish" || status === "future";

/** "LIVE as <slug>" for the report when a post may be live under a slug it must not have. */
const liveAs = (id, slug) => (slug ? `LIVE as "${slug}" (post ${id}): put it back to draft in the WordPress admin now` : `MAYBE LIVE (post ${id}; its slug and status could not be read): check it in the WordPress admin now`);

/**
 * After an error once the publish request was sent (its response lost, or a read after it failed): read the post by id and, when it is
 * live under another slug than the file's, put it back to draft. Always throws: the original error, or WrittenButDifferent for a slug
 * collision. When the post cannot be read or put back, the report says liveAs with the id, and the run exits non-zero.
 */
async function wpAfterPublishError(api, id, slug, report, written, err) {
  if (err?.uncertain) { const w = written.findLast((x) => x.what === "publish" && x.id === id); if (w) w.uncertain = true; }
  let p = null;
  for (let i = 0; i < 2 && !p; i++) { try { p = await api.post(id); } catch { /* read again once */ } }
  if (!p) { report.liveAs = liveAs(id, null); throw err; }
  report.afterError = { id, status: p.status, slug: p.slug };
  if (wpLiveish(p.status) && p.slug !== slug) await wpRollbackSlug(api, id, slug, p.slug, report, written);
  throw err;
}

/** A post WordPress published under a unique slug ("<slug>-2"): back to draft at once (never deleted). Always throws. */
async function wpRollbackSlug(api, id, slug, gotSlug, report, written) {
  let status = null;
  try {
    const r = await api.updatePost(id, { status: "draft" });
    written.push({ what: "unpublish", id, why: "slug-collision" });
    status = r?.status ?? null;
    if (status !== "draft") { try { status = (await api.post(id))?.status ?? status; } catch { /* the response is the answer */ } }
  } catch { status = null; }
  report.rolledBack = status === "draft";
  if (!report.rolledBack) report.liveAs = liveAs(id, gotSlug);
  throw new WrittenButDifferent(`WordPress published post ${id} as "${gotSlug}", not "${slug}" (another post holds the slug). ${report.rolledBack ? `It was put back to draft and keeps the slug "${gotSlug}"` : `Putting it back to draft FAILED: it is ${report.liveAs}`}; find the post that holds "${slug}" (another user's draft, or a trashed post) and remove it, then remove or rename post ${id} in the WordPress admin before publishing again`, "slug-collision");
}

/** cms draft | publish for WordPress. */
async function wpWriteCmd(mode, flags, deps) {
  const ws = wpWriteSettings(flags);
  const dry = !!flags.dry;
  if (!ws.writesOn && !dry) throw new Refused(WORDPRESS_WRITES_OFF, "wordpress-writes-off");
  const o = options(flags);
  const { file, dir, parsed } = readFile(flags);
  const base = baseOf(file, flags);
  const v = checkFile(file, parsed, base, o);
  const m = parsed.meta;
  const written = [];
  const report = { cms: "wordpress", action: mode, file, slug: m.slug, dry, highRisk: v.highRisk, warnings: v.warnings, written };
  const api = wpWriterFor(flags, deps, ws.writesOn && !dry);
  report.writes = api.writes;
  try {
    return await wpWrite(mode, { flags, ws, o, file, dir, parsed, base, v, m, report, written, api, dry });
  } catch (e) { e.wpReport = report; report.calls = api.calls; throw e; }
}

async function wpWrite(mode, { flags, ws, o, file, dir, parsed, base, v, m, report, written, api, dry }) {
  const hasId = m.id != null && m.id !== "";
  // 1. Reads and refusals: nothing is written before every check below passed.
  const badSeo = seoNotWritable(parsed, base, ws.seoMeta);
  if (badSeo.length) throw new Refused(`${badSeo.join(", ")} ${hasId ? "changed" : "set"} in the file, but this site's REST API cannot write ${badSeo.length > 1 ? "them" : "it"} (no "seoMeta" for ${badSeo.length > 1 ? "them" : "it"} in the settings): set ${badSeo.length > 1 ? "them" : "it"} in the WordPress admin, or keep ${badSeo.length > 1 ? "them" : "it"} ${hasId ? "as in the previous version" : "null (noIndex false)"}`, "seo-not-writable");
  const { me, caps } = await wpRoleCheck(api, report);
  if (mode === "publish" && !caps.publish_posts) throw new Refused(`the user of the Application Password cannot publish posts (no publish_posts capability)`, "wordpress-no-capability");
  let target = null;
  if (hasId) {
    if (mode === "draft") throw new Refused(`${m.slug}: post ${m.id} is a published post; WordPress keeps no separate draft of a live post (saving would change the live page). Publish it through the reviewed merge instead`, "wordpress-live-no-draft");
    if (!base) throw new Refused(`${m.slug}: a file with an id needs its previous version (--base or --base-ref), so edits made in WordPress are not overwritten`, "no-base");
    target = await api.post(m.id);
    if (!target) throw new Refused(`post ${m.id} (${m.slug}) is not in WordPress (deleted, trashed, or not visible to this user)`, "no-post");
    if (target.slug !== m.slug) throw new Refused(`post ${m.id} is "${target.slug}" in WordPress but the file says "${m.slug}": the file does not belong to that post`, "other-post");
    if (target.status !== "publish") throw new Refused(`post ${m.slug} is "${target.status}" in WordPress; the mirror only updates published posts`, "not-published");
  } else {
    const hits = await api.postsBySlug(m.slug);
    if (hits.length > 1) throw new Refused(`slug "${m.slug}" is used by ${hits.length} posts in WordPress (ids ${hits.map((p) => p.id).join(", ")})`, "slug-taken");
    target = hits[0] || null;
    if (target && !["publish", "draft", "pending"].includes(target.status)) throw new Refused(`slug "${m.slug}" is already used by a ${target.status} post (${target.id})`, "slug-taken");
    if (target && mode === "draft" && target.status === "publish") throw new Refused(`slug "${m.slug}" is a published post (${target.id}); WordPress keeps no separate draft of a live post`, "wordpress-live-no-draft");
  }
  // Terms of a new post: existing ones only, by slug.
  const terms = {};
  if (!target || target.status !== "publish") {
    for (const key of ["categories", "tags"]) {
      const want = Array.isArray(m[key]) ? m[key].map(String) : [];
      if (!want.length) continue;
      const got = await api.termsBySlug(key, want);
      const ids = want.map((s) => got.find((t) => t.slug === s)?.id ?? null);
      const missing = want.filter((_, i) => !ids[i]);
      if (missing.length) throw new Refused(`${key} ${missing.map((s) => JSON.stringify(s)).join(", ")} do not exist on the site; the mirror never creates terms (create them in the WordPress admin first, or remove them from the file)`, "term-missing");
      terms[key] = ids;
    }
  }
  // The media library, read once to recognise a draft or post this file made (its images are already uploaded).
  const mediaApi = wpMediaApi(api, ws.mediaSlugPrefix, written);
  const needsMedia = !!o.media && (mediaRefsOf(parsed.body, o.media.prefix).images.length > 0 || !!coverRefOf(parsed, o.media));
  if (needsMedia && !caps.upload_files) throw new Refused("the user of the Application Password cannot upload files (no upload_files capability), and this file has local images", "wordpress-no-capability");
  const index = needsMedia || (o.media && base && (mediaRefsOf(base.body, o.media.prefix).images.length > 0 || coverRefOf(base, o.media))) ? await mediaIndex(mediaApi) : null;
  const rw = index ? (p, sha) => rewriteVersion(p, { media: o.media, index, ref: sha }) : (p) => p;
  const baseRef = flags.base ? null : flags["base-ref"] ? String(flags["base-ref"]) : null;
  const current = rw(parsed, null);
  const previous = base ? rw(base, baseRef) : null;
  if (target) {
    const live = wpPostState(target);
    if (!hasId && target.status === "publish") {
      // A published post with this slug and no id in the file: only the post this very file made (a publish that landed
      // before its write-back); then there is nothing to write.
      if (wpDiff(live, wpFileState(current)).length) throw new Refused(`slug "${m.slug}" is already used by a published post (${target.id}) that is not this file; export it to get its file`, "slug-taken");
      report.claimedBySlug = { id: target.id, matched: "this version" };
    } else if (!hasId) {
      // An unpublished draft: only this mirror's own (same user, and one of this file's versions).
      if (report.user.id != null && target.author !== report.user.id) throw new Refused(`an unpublished ${target.status} with slug "${m.slug}" (${target.id}) belongs to another user; pick another slug or remove that draft in the WordPress admin`, "foreign-draft");
      const versions = [current, ...(previous ? [previous] : []), ...gitVersionsOf(file, rw).map((x) => x.parsed)];
      if (!versions.some((ver) => !wpDiff(live, wpFileState(ver)).length)) throw new Refused(`an unpublished ${target.status} with slug "${m.slug}" (${target.id}) exists and was not made from this file (it was edited in the admin, or it belongs to something else); check it in the WordPress admin`, "foreign-draft");
      report.reusedDraft = target.id;
    } else {
      // A live post with an id: it must still equal the previous version (raw or rendered form), or already this one.
      const head = wpFileState(current);
      if (wpDiff(live, head).length) {
        const drift = wpDiff(live, wpFileState(previous));
        if (drift.length) throw new Refused(`the live post "${m.slug}" changed outside the mirror (${drift.join(", ")} differ from the previous file); export it again before editing`, "live-changed");
      }
    }
  }
  // A post of this user that an earlier run published under a unique slug ("<slug>-2" .. "<slug>-9", the publish's response or the
  // read after it lost) and that was made from this file: never add another post next to it. A live one goes back to draft.
  if (!hasId) {
    const candidates = Array.from({ length: 8 }, (_, i) => `${m.slug}-${i + 2}`);
    const versions = [current, ...(previous ? [previous] : []), ...gitVersionsOf(file, rw).map((x) => x.parsed)];
    const mine = (await api.postsBySlugs(candidates)).filter((p) => report.user.id != null && p.author === report.user.id && ["publish", "future", "draft", "pending", "private"].includes(p.status));
    const left = mine.filter((p) => versions.some((ver) => !wpDiff({ ...wpPostState(p), slug: m.slug }, wpFileState(ver)).length));
    if (left.length) {
      report.leftovers = left.map((p) => ({ id: p.id, slug: p.slug, status: p.status }));
      const names = left.map((p) => `post ${p.id} "${p.slug}" (${p.status})`).join(", ");
      const live = left.filter((p) => wpLiveish(p.status));
      if (!live.length || dry) throw new Refused(`${names} is this file's post from an earlier run, published under a unique slug because another post holds "${m.slug}". Nothing new is created: find the post that holds "${m.slug}" (another user's draft, or a trashed post) and remove it, then remove or rename ${left.length > 1 ? "these" : "this one"} in the WordPress admin${live.length ? ` (${live.map((p) => `post ${p.id} is ${liveAs(p.id, p.slug)}`).join("; ")})` : ""}`, "slug-leftover");
      for (const p of live) {
        let status = null;
        try { const r = await api.updatePost(p.id, { status: "draft" }); written.push({ what: "unpublish", id: p.id, why: "slug-leftover" }); status = r?.status ?? null; } catch { status = null; }
        if (status !== "draft") report.liveAs = [report.liveAs, liveAs(p.id, p.slug)].filter(Boolean).join("; ");
      }
      report.rolledBack = !report.liveAs;
      throw new WrittenButDifferent(`${names} is this file's post from an earlier run, published under a unique slug because another post holds "${m.slug}". ${report.rolledBack ? "It was put back to draft" : `Putting it back to draft FAILED: ${report.liveAs}`}. Nothing new is created: find the post that holds "${m.slug}" and remove it, then remove or rename the leftover in the WordPress admin before publishing again`, "slug-leftover");
    }
  }
  if (dry) {
    report.wouldCreate = !target;
    report.target = target ? { id: target.id, status: target.status } : null;
    report.media = needsMedia ? { local: [...new Set(mediaRefsOf(parsed.body, o.media.prefix).images)].length + (coverRefOf(parsed, o.media) ? 1 : 0), inLibrary: index ? index.size : 0 } : null;
    report.calls = api.calls; out(report); return 0;
  }

  // 2. Media: upload (or find by bytes) and read back every local image; the body gets the media URLs.
  let sent = parsed;
  if (o.media) {
    const r = await prepareMedia({ api: mediaApi, parsed, media: o.media, dry: false });
    sent = r.parsed;
    if (r.images.length) report.media = r.images.map(({ url, file: rel, hash, reused, uploaded, mediaId, cmsUrl, verified, cover }) => ({ url, file: rel, hash, reused, uploaded, mediaId: mediaId ?? null, cmsUrl: cmsUrl ?? null, ...(cover ? { cover } : {}), verified: !!verified }));
  }
  const cover = sent.cover ? { id: sent.cover.id, alt: String(m.imageAlt ?? "") } : null;
  if (cover) {
    const item = await api.mediaItem(cover.id);
    if ((item.alt_text ?? "") !== cover.alt) {
      await api.updateMedia(cover.id, { alt_text: cover.alt });
      written.push({ what: "media-alt", id: cover.id });
      const back = await api.mediaItem(cover.id);
      if ((back.alt_text ?? "") !== cover.alt) throw new WrittenButDifferent(`the cover's alt text did not stick (media ${cover.id} has "${String(back.alt_text).slice(0, 80)}")`);
    }
    report.cover = { id: cover.id, alt: true };
  }

  // 3. The post.
  const head = wpFileState(sent);
  const meta = {};
  if (ws.seoMeta?.title && JSON.stringify(m.seoTitle ?? null) !== JSON.stringify(previous ? previous.meta.seoTitle ?? null : null)) meta[ws.seoMeta.title] = m.seoTitle ?? "";
  if (ws.seoMeta?.description && JSON.stringify(m.seoDescription ?? null) !== JSON.stringify(previous ? previous.meta.seoDescription ?? null : null)) meta[ws.seoMeta.description] = m.seoDescription ?? "";
  const hasMeta = Object.keys(meta).length > 0;
  let id = target?.id ?? null;
  if (!target) {
    const fields = { status: "draft", slug: m.slug, title: m.title, content: head.html, excerpt: m.excerpt ?? "", ...(cover ? { featured_media: cover.id } : {}), ...terms, ...(hasMeta ? { meta } : {}) };
    const created = await api.createPost(fields);
    id = created.id;
    written.push({ what: "create-draft", id });
    report.created = id;
    await wpCheck(api, id, { slug: m.slug, status: "draft", sent: { title: m.title, excerpt: m.excerpt ?? "", html: head.html }, head, image: cover ? cover.id : undefined, ...(hasMeta ? { meta } : {}) }, report, "draft");
  } else if (target.status !== "publish") {
    const diff = wpDiff(wpPostState(target), head);
    if (diff.length || hasMeta || Object.keys(terms).length) {
      await api.updatePost(id, { title: m.title, content: head.html, excerpt: m.excerpt ?? "", ...(cover ? { featured_media: cover.id } : {}), ...terms, ...(hasMeta ? { meta } : {}) });
      written.push({ what: "update-draft", id });
      await wpCheck(api, id, { slug: m.slug, status: target.status, sent: { title: m.title, excerpt: m.excerpt ?? "", html: head.html }, head, image: cover ? cover.id : undefined, ...(hasMeta ? { meta } : {}) }, report, "draft");
    } else report.draftReason = "the WordPress draft already matches the file";
  }

  if (mode === "draft") {
    const p = await api.post(id);
    report.id = id;
    report.status = p?.status ?? null;
    report.previewUrl = p?.link ? `${p.link}${p.link.includes("?") ? "&" : "?"}preview=true` : null;
    report.previewNeedsLogin = true;
    report.calls = api.calls; out(report); return 0;
  }

  // 4. Publish (a draft), or update the live post in place.
  let sentFields = {};
  if (!target || target.status !== "publish") {
    sentFields = { title: m.title, excerpt: m.excerpt ?? "", html: head.html };
    const same = (await api.postsBySlug(m.slug)).filter((p) => p.id !== id);
    if (same.length) throw new Refused(`another post (${same.map((p) => `${p.id} ${p.status}`).join(", ")}) has the slug "${m.slug}": WordPress would publish this one as "${m.slug}-2". Nothing was published; the draft ${id} stays`, "slug-collision");
    // Listed before the request: a lost response may still have published.
    written.push({ what: "publish", id });
    let res;
    try { res = await api.updatePost(id, { status: "publish" }); }
    catch (e) { await wpAfterPublishError(api, id, m.slug, report, written, e); }
    report.published = true;
    // The slug and status come from the publish response itself; a response without them is read back by id.
    let now = res && typeof res.slug === "string" && typeof res.status === "string" ? { slug: res.slug, status: res.status } : null;
    if (!now) {
      try { const p = await api.post(id); now = p ? { slug: p.slug, status: p.status } : null; }
      catch (e) { await wpAfterPublishError(api, id, m.slug, report, written, e); }
    }
    // WordPress made the slug unique at publish: take it down again at once (back to draft, never deleted).
    if (now && wpLiveish(now.status) && now.slug !== m.slug) await wpRollbackSlug(api, id, m.slug, now.slug, report, written);
  } else {
    const diff = wpDiff(wpPostState(target), head);
    const fields = {};
    if (diff.includes("title")) fields.title = m.title;
    if (diff.includes("body")) fields.content = head.html;
    if (diff.includes("excerpt")) fields.excerpt = m.excerpt ?? "";
    if (diff.includes("image") && cover) fields.featured_media = cover.id;
    if (hasMeta) fields.meta = meta;
    if (diff.includes("slug")) throw new Refused("the slug of a live post never changes here", "other-post");
    if (!Object.keys(fields).length) { report.published = false; report.reason = "WordPress already matches the file"; }
    else { await api.updatePost(id, fields); written.push({ what: "update-live", id, fields: Object.keys(fields) }); report.published = true; }
    sentFields = { ...(fields.title !== undefined ? { title: fields.title } : {}), ...(fields.excerpt !== undefined ? { excerpt: fields.excerpt } : {}), ...(fields.content !== undefined ? { html: fields.content } : {}) };
  }
  // Read back: what was sent must be stored as sent (raw), and every part of the file must show (raw or rendered form;
  // parts of a live post that were not sent keep their old stored form).
  let final;
  try { final = await wpCheck(api, id, { slug: m.slug, status: "publish", sent: sentFields, head, image: cover ? cover.id : undefined, ...(hasMeta ? { meta } : {}) }, report, "live"); }
  catch (e) { if (e instanceof WrittenButDifferent || !(!target || target.status !== "publish")) throw e; await wpAfterPublishError(api, id, m.slug, report, written, e); }
  report.id = id;
  report.status = final.status;
  report.publishedAt = gmtOf(final.date_gmt);
  report.liveUrl = final.link ?? null;
  try { const revs = await api.revisions(id); report.revisions = { count: Array.isArray(revs) ? revs.length : null, latest: Array.isArray(revs) && revs[0] ? revs[0].id : null }; }
  catch (e) { report.revisions = { count: null, error: e.status ? `HTTP ${e.status}` : e.message }; }
  if (flags["write-back"] && report.verified) {
    const meta2 = { ...parsed.meta, id: String(final.id), status: final.status, publishedAt: gmtOf(final.date_gmt) };
    writeFileSync(file, stringifyMirror(meta2, parsed.body));
    report.wroteBack = ["id", "status", "publishedAt"];
  }
  report.calls = api.calls;
  out(report);
  return report.verified ? 0 : 2;
}

/** Read back after a write; a difference is exit 2 (written, but not what was sent). */
async function wpCheck(api, id, { slug, status, sent = {}, head, image, meta }, report, step) {
  const rb = await wpReadBack(api, id, { slug, status, title: sent.title, excerpt: sent.excerpt, html: sent.html, image, meta });
  if (rb.post && head) for (const part of wpDiff(wpPostState(rb.post), { ...head, image: undefined })) if (!rb.problems.includes(part === "body" ? "content" : part) && part !== "slug") rb.problems.push(part === "body" ? "content" : part);
  report.readBack = { ...(report.readBack || {}), [step]: { ok: rb.problems.length === 0, problems: rb.problems, contentHash: rb.contentHash ?? null, rawExact: rb.rawExact ?? null } };
  if (step === "live") report.verified = rb.problems.length === 0;
  if (rb.problems.length) {
    if (step === "live") report.mismatch = rb.problems;
    throw new WrittenButDifferent(`after the ${step} write, WordPress post ${id} differs from what was sent (${rb.problems.join(", ")})`, "read-back-mismatch");
  }
  return rb.post;
}

/** cms unpublish (WordPress): a live post back to draft, never deleted. --file <mirror file> or --id <post id>. */
async function wpUnpublishCmd(flags, deps) {
  const ws = wpWriteSettings(flags);
  const dry = !!flags.dry;
  if (!ws.writesOn && !dry) throw new Refused(WORDPRESS_WRITES_OFF, "wordpress-writes-off");
  let slug = null, id = flags.id != null ? Number(flags.id) : null, file = null;
  if (flags.file) {
    const r = readFile(flags);
    file = r.file; slug = r.parsed.meta.slug;
    if (r.parsed.meta.id != null && r.parsed.meta.id !== "") id = Number(r.parsed.meta.id);
  }
  if (id == null && !slug) throw new Error("give --file <mirror file> or --id <post id>");
  const written = [];
  const report = { cms: "wordpress", action: "unpublish", file, slug, dry, written };
  const api = wpWriterFor(flags, deps, ws.writesOn && !dry);
  try {
    await wpRoleCheck(api, report);
    let p;
    if (id != null) p = await api.post(id);
    else { const hits = (await api.postsBySlug(slug)).filter((x) => x.status === "publish"); if (hits.length > 1) throw new Refused(`${hits.length} published posts have slug "${slug}"`, "slug-taken"); p = hits[0] || null; }
    if (!p) throw new Refused(`no post ${id ?? slug} in WordPress`, "no-post");
    if (slug && p.slug !== slug) throw new Refused(`post ${p.id} is "${p.slug}" in WordPress but the file says "${slug}"`, "other-post");
    report.id = p.id; report.slug = p.slug;
    if (p.status !== "publish") { report.unpublished = false; report.reason = `the post is already "${p.status}"`; report.calls = api.calls; out(report); return 0; }
    const before = { slug: p.slug, title: p.title?.raw, html: p.content?.raw };
    if (dry) { report.wouldUnpublish = true; report.calls = api.calls; out(report); return 0; }
    await api.updatePost(p.id, { status: "draft" });
    written.push({ what: "unpublish", id: p.id });
    const rb = await wpReadBack(api, p.id, { ...before, status: "draft" });
    report.readBack = { ok: rb.problems.length === 0, problems: rb.problems };
    report.unpublished = rb.post?.status === "draft";
    report.verified = rb.problems.length === 0;
    report.calls = api.calls; out(report);
    return report.verified ? 0 : 2;
  } catch (e) { e.wpReport = report; report.calls = api.calls; throw e; }
}

/** cms revisions --id <post id> (WordPress, credentials, GET only): the post's stored revisions. */
async function wpRevisionsCmd(flags, deps) {
  if (flags.id == null) throw new Error("give --id <post id>");
  const api = wpWriterFor(flags, deps, false);
  const p = await api.post(flags.id);
  if (!p) { out({ cms: "wordpress", action: "revisions", id: Number(flags.id), found: false, calls: api.calls }); return 1; }
  const revs = await api.revisions(p.id);
  out({ cms: "wordpress", action: "revisions", id: p.id, slug: p.slug, status: p.status, contentHash: wpBodyHash(p.content?.raw), count: revs.length, revisions: revs.map((r) => ({ id: r.id, modifiedAt: gmtOf(r.modified_gmt), author: r.author ?? null })), calls: api.calls });
  return 0;
}

async function wordpressCms(sub, flags, deps) {
  const run = {
    export: wpExportCmd, inspect: wpInspectCmd, schema: wpInspectCmd, post: wpPostCmd, validate: validateCmd, "media-refs": mediaRefsCmd,
    draft: (f, d) => wpWriteCmd("draft", f, d), publish: (f, d) => wpWriteCmd("publish", f, d), unpublish: wpUnpublishCmd, revisions: wpRevisionsCmd,
  }[sub];
  try {
    if (sub === "discard" || sub === "preview-check") {
      if (!wpWriteSettings(flags).writesOn) throw new Refused(WORDPRESS_WRITES_OFF, "wordpress-writes-off");
      if (sub === "preview-check") throw new Refused("preview-check is for EmDash; on WordPress, drafts are unpublished posts (cms draft) and are never public", "wordpress-not-supported");
      out({ cms: "wordpress", action: "discard", refusal: "no-draft", discarded: false, reason: "WordPress drafts are never deleted or trashed by the mirror; remove an unwanted draft in the WordPress admin" });
      return 4;
    }
    if (!run) throw new Error("usage (WordPress): cms export|inspect|post|validate|media-refs|draft|publish|unpublish|revisions (see docs/cms-mirror.md)");
    return await run(flags, deps);
  } catch (e) {
    const r = e.wpReport ? { ...e.wpReport } : {};
    if (e instanceof Refused) { out({ cms: "wordpress", action: sub, ...r, refused: true, refusal: e.refusal, error: e.message }); return 3; }
    if (e instanceof WrittenButDifferent) { out({ cms: "wordpress", action: sub, ...r, verified: false, ...(e.refusal ? { refusal: e.refusal } : {}), error: e.message }); return 2; }
    if (e instanceof MediaError) { out({ cms: "wordpress", action: sub, ...r, refused: e.exit === 3, refusal: e.refusal, error: e.message }); return e.exit || 1; }
    if (e instanceof WordPressError) { out({ cms: "wordpress", action: sub, ...r, error: e.message, status: e.status, url: e.url, code: e.code, ...(e.uncertain ? { uncertain: true } : {}) }); return e.code === WRITES_OFF_CODE ? 3 : 1; }
    if (e.report) { out({ cms: "wordpress", action: sub, ...r, error: e.message, ...e.report }); return 1; }
    throw e;
  }
}
