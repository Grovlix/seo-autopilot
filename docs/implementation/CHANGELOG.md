# Implementation log

Dated session entries; history is preserved. Product release notes are in the root `CHANGELOG.md`.

## 2026-12-10 (D79: WordPress writes, on feat/w23-wordpress-writes; code change, nothing deployed)
- **Code:** `src/cms/wordpress.mjs` `createWordPressWriter`; `src/cms/commands.mjs` WordPress `draft`, `publish`, `unpublish`, `revisions`, `discard` (exit 4), the writes switch (`"writes": true`) and `WORDPRESS_USER`/`WORDPRESS_APP_PASSWORD`.
- **Tests:** `test/cms-wordpress-write.test.mjs` (29) on `test/fake-wordpress-server.mjs` (node:http): writes off sends nothing; create, update, publish, unpublish; media reuse; 401/403/500 mid-run; timeout uncertain; slug collision; read-back mismatch; terms; SEO; capabilities. `test/cms-wordpress.test.mjs`: the writes-off message.
- **Documentation:** `docs/cms-mirror.md` "WordPress writes", D79, STATUS, root CHANGELOG.
- **Deployment:** none.

## 2026-12-02 (D78: read-only WordPress adapter, on feat/w4a-wordpress-readonly; code change, nothing deployed)
- **Code:** new `src/cms/wordpress.mjs` (GET-only REST client: pagination by `X-WP-TotalPages`, `per_page` capped at 100, timeout, response size cap, at least 250 ms between requests (default 1 s), no retries, errors with HTTP status and URL; Yoast head, featured image, post to mirror file with the slug kept exactly); new `src/cms/wp-html.mjs` (HTML to Markdown and back, raw-HTML blocks for the rest, per-block round-trip check); `src/cms/commands.mjs` (WordPress dispatch: export, inspect/schema, post, validate, media-refs; write commands refused); `bin/seo-autopilot.mjs` help line.
- **Tests:** `test/cms-wordpress.test.mjs` (19), `test/cms-wordpress-html.test.mjs` (8), fake fetch `test/fixtures/fake-wordpress.mjs`, recorded responses `test/fixtures/wordpress/recorded.json` (12 public GETs, trimmed). `npm test`: 871 tests, 869 pass, 0 fail, 2 skipped (main at 375ce3c: 844/842/0/2).
- **Live (read only):** `cms inspect` + `cms export` against a WordPress 7.1 blog's public API, 5 GETs; 5/5 posts written, 0 skipped, 4 with raw-HTML blocks (a table; pasted HTML documents; figures with size classes); `cms validate` ok. Output kept in a scratch folder, not committed.
- **Documentation:** `docs/cms-mirror.md` WordPress section, root `CHANGELOG.md`, D78, STATUS.
- **Deployment:** none.

## 2026-11-26, round 4 (D77 amended: review R10 round 3 fixes to the drift window, on feat/cms-discard-slug-update; code change, nothing deployed)
- **Code:**
  - `src/cms/mirror.mjs`: the `live-older-version` refusal text is built by `olderVersionReason`; it names both causes (a rollback in the admin, or a newer merged version that was never published) and both ways out (`--base-ref` = the first commit named, only when no other file is pending; or publish the newest version's text in the admin), and says to compare the live post with both commits before exporting (R3-1). The refusal logic is unchanged.
  - `writePlan`: `last` is the newest window version with `diffState(x.state, head).length > 0` (was `!sameState`, which skips SEO when one side has no SEO keys) (R3-2, R10's X4).
- **Tests:** 2 "R10r3" tests in `test/cms-discard-idless.test.mjs`, both red before the change (X4 refused, X1 old wording). `npm test`: 791 tests, 788 pass, 0 fail, 3 skipped (the third is "python 3.10+ not installed" on this Mac, environment).
- **Sims (scratchpad copies, not committed):** R10's `sim/r10-r3.mjs` as written: 7/9, the two misses are X1 and X4, whose "finding" assertions describe the old behaviour; with those two assertions flipped to the fix: 9/9. T16 round-3 window sim 12/12; T16 round-2 sim 20/20.
- **Documentation:** `docs/cms-mirror.md` (same error text, causes, ways out, and the R3-3 known limit: a rollback to the `--base-ref` version itself is not detected while the point is stuck), root `CHANGELOG.md`, D77 amendment, STATUS.
- **Deployment:** none. No EmDash, GitHub Actions or Telegram call.

## 2026-11-26, round 3 (D77 amended: review R10 round 2 fixes to the drift window, on feat/cms-discard-slug-update; code change, nothing deployed)
- **Code (`d771fdd`):**
  - `src/cms/mirror.mjs` `writePlan`: a window match must be the newest window version that differs from this file; an older one is refused `live-older-version` (R1).
  - `src/cms/commands.mjs`: `rangeVersionsOf` returns nothing unless `--base-ref` is an ancestor of HEAD (R2); `draft` no longer passes a base ref to the window (R3); `safeRef` keeps refs starting with `-` away from git and `--end-of-options` is passed (R6); a window match is added to `highRisk` (R1).
- **Tests:** 5 "R10r2" tests in `test/cms-discard-idless.test.mjs`, all 5 red on `561277b` first. `npm test`: 789 tests, 787 pass, 0 fail, 2 skipped. cms tests 93/93.
- **Sims (ops repository evidence `T16/round3`):** R10's window sim with W1, W3, W4 asserting refusal: 12/12 on `d771fdd` (7/12 on `561277b`); R10's unchanged window sim on `d771fdd`: 8/12, exactly W1, W3, W4 and W7's 60-back match flipped. R10's round-1 sim 20/20; R8's round-2 sim 35/35.
- **Documentation:** `docs/cms-mirror.md` (window rule, rebase merges, `live-older-version`), root `CHANGELOG.md`, D77 amendment, STATUS.
- **Deployment:** none. No EmDash, GitHub Actions or Telegram call.

## 2026-11-26, later still (D77 amended: review R8 round 2 item 1, stuck published point, on feat/cms-discard-slug-update; code change, nothing deployed)
- **Code (`9039b94`):**
  - `src/cms/commands.mjs`: `rangeVersionsOf(file, baseRef)` lists the file's versions on HEAD's first-parent history after `--base-ref`; `saveDraft` passes them to `writePlan` only for a file that owns its post (id, or accepted claim); reports `liveMatchedVersion`. `claimProblem` unchanged.
  - `src/cms/mirror.mjs`: `writePlan` takes `between`; when live drifts from base but equals one of those versions, that version becomes the previous version (`planAgainst`).
- **Tests:** 4 new "R8r2 stuck point" tests in `test/cms-discard-idless.test.mjs`. The id case failed before the change (exit 3); the 3 guards passed before and each fails under a matching mutation (no `--first-parent`, whole history, window from the start of history, claim from history, window off). `npm test`: 784 tests, 782 pass, 0 fail, 2 skipped.
- **Sims (ops repository evidence `T16/round2`):** R8's round-2 sim with the stuck-point scenarios asserting the fix: 35/35 on `9039b94`, 32/35 on `53a1026`. R10's round-2 sim 20/20; R8's walk 31/36, same lines as before.
- **Documentation:** `docs/cms-mirror.md` drift rule, root `CHANGELOG.md`, D77 amendment, STATUS.
- **Deployment:** none. No EmDash, GitHub Actions or Telegram call.

## 2026-11-26, later (D77 amended: review R10 fixes on feat/cms-discard-slug-update; code change, nothing deployed)
- **Code (`fad3e77`):**
  - `src/cms/commands.mjs`:
    - `discard` checks "no pending draft" (exit 4) first;
    - refuses `scheduled`;
    - accepts only a draft equal to the file at the closed pull request's head;
    - adds `--keep-refs` (`kept-ref`);
    - compares `_rev` on the re-read (autosave).
  - `claimProblem` accepts only the previous version (`--base-ref`) or this version, no git history. Claims are high-risk.
  - `src/cms/mirror.mjs`:
    - `writePlan` refuses first-time SEO keys over non-empty, different CMS SEO;
    - `validateFile` rejects removing every SEO key;
    - adds `seoIsSet` and `CONTENT_PARTS`.
  - `test/fixtures/fake-emdash.mjs`: a `skipRevision` autosave rewrites the draft revision in place; `adminAutosave` helper.
- **Found in EmDash 0.1.0:** no revision field can carry a pull-request marker safely (see D77 amendment for file:line).
- **Tests:**
  - 11 new tests in `test/cms-discard-idless.test.mjs`, written first: 10 red on `8b4903d` (the 11th checks the stand-in).
  - `npm test`: 780 tests, 778 pass, 0 fail, 2 skipped.
  - R10's sim adapted to assert the fixes: 20/20 (`8b4903d`: 10/20).
  - R8's walk: 31/36, identical to round 1.
- **Documentation:** `docs/cms-mirror.md` (discard rules, autosave, marker limit, `--keep-refs`, id-less rule, SEO rules, workflow, limits), root `CHANGELOG.md`, D77 amendment.
- **Deployment:** none. No EmDash, GitHub Actions or Telegram call.

## 2026-11-26 (D77: `cms discard` and files without an id, review R8 F4/F5, on feat/cms-discard-slug-update from main fc34f93; code change, nothing deployed)
- **Code:** `src/cms/commands.mjs`: `discard` command; `gitVersionsOf`; `claimProblem` (an id-less file may claim the published post with its slug when live equals one of its committed versions and no other file stands for it); `checkAdded` (read-only keys added must equal the CMS); refusal codes in the report; `readFile` returns the folder. `src/cms/mirror.mjs`: `readOnlyOf`, `partsFor`, `sameState`; `writePlan` compares SEO only when both sides have it; `validateFile` returns `addedReadOnly`. `src/cms/emdash.mjs`: `discardDraft` and the 0.1.0 source facts. `test/fixtures/fake-emdash.mjs`: the discard-draft route as 0.1.0 has it.
- **Found in EmDash 0.1.0 (npm package source):** a discard-draft route exists and only clears the draft pointer (see D77 for file:line).
- **Tests:** new `test/cms-discard-idless.test.mjs` (23). `npm test` 769 tests, 767 pass, 0 fail, 2 skipped (main fc34f93: 746/744/0/2, no failures before the change).
- **Documentation:** `docs/cms-mirror.md` (command, exit code 4, refusal codes, safety rules, pull-request workflow, limits), root `CHANGELOG.md`, `bin/seo-autopilot.mjs` usage line.
- **Deployment:** none. No EmDash, GitHub Actions or Telegram call was made.

## 2026-11-26 (D70 follow-up: settings `revisionsProven: false` turns writes off, on fix/cms-revisions-proven-false from main e54723d; code change, nothing deployed)
- **Code:** `src/cms/commands.mjs`: `options()` sets `writesOff` when the settings file has `revisionsProven: false`. `draft` and `publish` refuse at the start (exit 3) unless `--dry`; `writeGuard` checks it before the schema. Found on a live export: with a token that has schema:read, the schema answer ("revisions") let draft saves through despite `false`, and an SEO-only publish never reached the guard.
- **Tests:** new `test/cms-mirror-revisions-off.test.mjs` (6). The 5 refusal and dry-run tests fail at e54723d and pass after; the `true` control passes on both.
- **Documentation:** `docs/cms-mirror.md` safety rule (also: `preview-check` is a write), root `CHANGELOG.md`.
- **Deployment:** none.

## 2026-11-26 (D70 review R2c follow-up N1 on fix/cms-mirror-dir-guard, from main c47cdcb; code change, nothing deployed)
- **Code:** `src/cms/commands.mjs` `mirrorFolderProblem`: the mirror folder must sit inside its git repository (found along the path as written) or the working folder, with no symbolic link below that point; checked by `export`, `validate` (every folder, `--dir` or the files' own) and `draft`/`publish` before any read, write or call.
- **Tests:** new `test/cms-mirror-dir-guard.test.mjs` (4: linked `posts/` in validate and export, `--files` with `..`, plain folder still works and an outside folder is refused). All 4 fail at c47cdcb and pass after. Temporary folders in the other cms tests are now git repositories. `npm test` 740 tests, 738 pass, 0 fail, 2 skipped.
- **Documentation:** `docs/cms-mirror.md` safety rule, root `CHANGELOG.md`.
- **Deployment:** none.

## 2026-11-26 (D70 review R2b fixes on feat/emdash-cms-mirror; code and documentation change, nothing deployed)
- **Code:** rebased on main 0f16c54. `src/cms/commands.mjs`: publish only the current file (a pending older version is overwritten first; `confirmDraft` re-reads it before the publish call); export skips unsafe slugs, slugs shared by several posts, and symbolic links; `unsafePostFile` refuses symbolic links and files outside the posts folder in `validate` and `publish`; `validate` defaults to the files' folder and rejects an id on a new file. `src/cms/mirror.mjs`: U+2028/U+2029 escaped in front matter. Stand-in: posts may set `locale`.
- **Tests:** new `test/cms-mirror-r2b.test.mjs` (8 tests: F1 twice, F2, F3, F4, F5, F6, symbolic links). All 8 fail at c2cc6c6 (the rebased R2 head) and pass after. The review's proof scripts t1 to t12, run against this tree: t8 no longer publishes the old text, t9 R2/R3 and t10 L1 skip or report, t11 validates; t9 R1 (a draft saved at the publish call itself) still lands and is reported by the read-back (exit 2), as documented. `npm test` 736 tests, 734 pass, 0 fail, 2 skipped.
- **Documentation:** `docs/cms-mirror.md` (only the current file goes live, plain post files, `--dir` in the CI line, finish a half-done publish before reverting, race and locale limits), D70 "Review R2b".
- **Deployment:** none. No live CMS write.

## 2026-11-26 (D70 review R2 fixes on feat/emdash-cms-mirror; code and documentation change, nothing deployed)
- **Code:** rebased on main 1924190. `src/cms/commands.mjs` (`loadTarget` refuses: id without a base, 404/trashed, slug mismatch, status not published, a new file on someone else's row; `foreignDraft` compares the whole pending data with `_slug` against the file's versions; `--settings` file with `revisionsProven` that the flag cannot override), `src/cms/mirror.mjs` (`draftMatches`, `writePlan` resume state, `preserveBlocks`, non-JSON front matter rejected, duplicates on every file), `src/cms/portable-text.mjs` (`markdownProblems`, `blank:false` links, strike mark name kept), `src/cms/emdash.mjs` (URL with credentials refused).
- **Tests:** new `test/cms-mirror-safety.test.mjs` (11 tests: fixes 1, 2, 3 (two), 4, 5, 6, 8, 9d, 10 and a trashed post). All 11 fail at b14d0bd (each on the behaviour, not on an import) and pass after. Stand-in `test/fixtures/fake-emdash.mjs` gained trashed and scheduled rows, editor drafts with `_slug`, and slug changes on publish. `npm test` 670 tests, 668 pass, 0 fail, 2 skipped.
- **Documentation:** `docs/cms-mirror.md` (settings file, ownership rules, resume, new-post undo, block keys), D70 "Review R2", root `CHANGELOG.md`.
- **Deployment:** none. No live CMS write.

## 2026-11-26 (D70 CMS mirror for EmDash; code change, nothing deployed)
- **Code:** new `src/cms/emdash.mjs` (client), `src/cms/portable-text.mjs` (converter with per-block round-trip check), `src/cms/mirror.mjs` (file format, validation, write plan), `src/cms/commands.mjs`; `bin/seo-autopilot.mjs` gains `cms`.
- **Tests:** `test/cms-portable-text.test.mjs` (9), `test/cms-mirror.test.mjs` (12) against an in-memory stand-in (`test/fixtures/fake-emdash.mjs`). `npm test` 537 tests, 535 pass, 0 fail, 2 skipped (before: 516, 514 pass, 2 skipped).
- **Local end to end:** a local EmDash 0.1.0 (`astro dev`, local database only): export (9 posts, 0 skipped, 1 JSON block), validate, draft refused without proof (exit 3), preview-check ok (revisions true, preview 200, public 404, not in sitemap or RSS, 3 pages unchanged), draft (live page unchanged, preview shows the change), publish (verified), re-run (no-op), git revert and publish (content, SEO and re-export identical to the original). Found: the EmDash 0.1.0 loader does not hydrate SEO, so `getSeoMeta` templates show the excerpt (documented in `docs/cms-mirror.md`).
- **Documentation:** `docs/cms-mirror.md`, D70, root `CHANGELOG.md`.
- **Deployment:** none. No live CMS was written to from this repository.

## 2026-11-26 (D74: languages, hreflang pairs, Arabic style guide on feat/arabic-languages-style, on main 1924190; code, tests, docs; nothing deployed)
- **Code:** `src/lib/languages.mjs` (new: translation groups, `searchConsole`, `hreflang` and `styleGuide` validation, Search Console filter), `src/lib/google-auth.mjs` (`searchAnalytics` filters), `src/core/config.mjs` (validation), `src/analysis/hreflang.mjs` and `src/jobs/hreflang.mjs`, `src/analysis/style-guide.mjs` and `src/jobs/style.mjs`, `src/jobs/gsc.mjs`, `daily`, `digest`, `research`, `rank` (pass `--language`), `src/jobs/index.mjs`.
- **Product content:** `knowledge/arabic-msa-style-guide.md`, `departments/skills/language-style-guide/SKILL.md`, the writer agents (`seo-drafter`, `seo-refresher`, `seo-snippet-optimizer`, `seo-local-content-writer`) and `seo-editor`.
- **Workflows (templates):** `seo-check.yml` (hreflang and style steps), `seo-implement.yml` and `seo-review.yml` (prompt text only). Not pushed to any `.github/workflows` path.
- **Tests:** `test/languages.test.mjs`, `test/hreflang.test.mjs`, `test/style-guide.test.mjs`; the three fail on 1924190. `npm test`: 638 tests / 636 pass before, 689 / 687 after, 0 fail, 2 skipped. Local files, a local git repository and injected fetch only.
- **Docs:** `docs/arabic.md`, `docs/jobs.md`, `docs/configuration.md`, D74, root `CHANGELOG.md`, `schema/seo-autopilot.config.schema.json`, regenerated `docs/registry.*` and `site/` (playbook count 30).
- **Not verified:** any live Search Console query with the filter (alpha-3 country code and regex operators follow Google's documented API but were not sent to Google), a real `seo-check` run, a model following the style prompts.

## 2026-11-26 (D76: weekly AEO workflow on feat/aeo-weekly-workflow, on main 253f32a; code (workflow template), tests and documentation; nothing deployed)
- **Code:** `templates/workflows/aeo.yml` (new). No change to `src/`: `upgrade`/`init` read every `*.yml` in the folder, so the template is installed and refreshed without an entry list.
- **Tests:** `test/workflows.test.mjs` (the aeo workflow test and an init/upgrade test; the generic per-file structure and security tests now cover `aeo.yml` too). Local simulation of the steps with a bare git remote and a stubbed DataForSEO host; no real provider or GitHub call.
- **Docs:** `docs/aeo.md` (Weekly workflow), `docs/jobs.md`, `docs/system-architecture.md` (13 templates), regenerated `docs/registry.*`, root `CHANGELOG.md`, D76 in `DECISIONS.md`, `STATUS.md`.
- **Deployment:** none.

## 2026-11-26 (D72 review R3b fixes on feat/dataforseo-cost-guard; code and documentation change, nothing deployed)
- **Code:** `src/lib/dataforseo.mjs` only: path check (`bad-path`), estimate on any non-ok status without a cost except 401/403/429, `sent` flag keeps the reservation when recording fails, token lock, stale takeover one at a time behind a `.lock.takeover` gate with a re-check, and an ownership check before each write, strict `costOf`, estimates rounded up, `realpath` ledger, balance readings per account login, `ledger-unwritable` reason.
- **Tests:** new `test/dataforseo-guard-r3b.test.mjs` (10 tests: A, C, three for D with child processes, E, F, G, H, I) and the HTTP-error test in `test/dataforseo-guard.test.mjs` (B). All 11 fail at 2e22928 and pass after. Stubbed fetch and local files only; no DataForSEO or Telegram call.
- **Proof:** the R3b proof script refuses or records every scenario A-H (its tiny-estimate section needs a null-safe log line, as the refusal leaves no month entry). The scan-spelling section still shows split, base64 and reversed hosts missed: documented as a heuristic.
- **Documentation:** D72 "Review R3b", `docs/configuration.md` (reasons, cost rule, lock, account-wide floor), root `CHANGELOG.md`.
- **Deployment:** none.

## 2026-11-26 (D73: AEO engine on feat/dataforseo-aeo-engine, on main fa66547, after the cost guard (#7) merged; code, tests, docs; nothing deployed)
- **Code:** `src/lib/ai-engines.mjs` (`dataforseo` engine: modes `ai_overview`, `ai_mode`, `llm_responses`; opt-in; guard and market required; one retry on task 40101 and 5xxxx; explicit `estimateUsd` per mode), `src/lib/aeo-config.mjs` (new: validation and defaults), `src/analysis/aeo.mjs` (new: Arabic-normalised alias matching, totals, report), `src/jobs/aeo.mjs` (new job, registered in `src/jobs/index.mjs`), `src/jobs/ai-visibility.mjs` (passes guard and market to a guarded engine), `src/core/config.mjs` (one hook for `aeo`, `dataforseo` in `research.engines`), `schema/seo-autopilot.config.schema.json`.
- **Tests:** `test/aeo.test.mjs` (14). Added the four new files that name DataForSEO to the reviewed list in `test/dataforseo-guard-r3.test.mjs` (one line in a file the cost guard (T8c) owns). `npm test`: 638 tests, 635 pass, 0 fail, 3 skipped (main alone: 623 / 622 / 0 / 1). Injected fetch only.
- **Docs:** `docs/aeo.md`, `docs/jobs.md`, D73 in `DECISIONS.md`, root `CHANGELOG.md`, regenerated `docs/registry.*`.
- **Real runs (not part of `npm test`):** two probe runs from the private ops repo's Actions (`aeo-probe`, runs 45728916496 and 45729625635, fork 714d8d4), $0.3354 in total; numbers in D73. No deployment.

## 2026-11-25 23:45 UTC (D69 review R1 fixes on fix/content-loss-guard; code and documentation change, nothing deployed)
- **Code:** `src/lib/git-history.mjs` (new: `gitNames` with quotepath off and -z, `revertBase` for merge/rebase/squash);
  `src/analysis/content-loss.mjs` (`stripInvisible`, page-setting controls, `headingSimilarity`, unrounded drop, override
  after head time); `src/jobs/content-guard.mjs` (`--repo`, `baseSettings`, `exactRevert`, `--revert-of`);
  `src/analysis/watch.mjs` (`failStreak`, 2-day rule, new-page publish window and not-live rule);
  `src/jobs/watch.mjs` (`--git-revert`, unpublish verification, `revert-failed`, `failed=` output);
  `src/adapters/index.mjs` (`unpublishSetting`, pure `unpublishText`).
- **Workflows:** `templates/workflows/seo-check.yml` guard step only (runs from `$RUNNER_TEMP`, base config, `created_at`,
  revert-of); `templates/workflows/seo-watch.yml` (`--git-revert`, reverts with state, `unpublish-failed` job). seo-check
  `on:`/permissions and seo-watch's check job permissions unchanged (owned by T7).
- **Tests:** `test/content-loss.test.mjs`, `test/watch.test.mjs`, `test/workflows.test.mjs`, `test/jobs-e2e.test.mjs`. The
  new tests were run against 3f11cd7 and fail there (9 in content-loss, 8 in watch). Local git repos and a local HTTP
  server only; no GitHub or provider call.
- **Docs:** `docs/content-automation.md`, `docs/jobs.md`, `docs/configuration.md`, D69 additions, root `CHANGELOG.md`.

## 2026-11-26 (D71: Claude subscription for every model job; checks on drafted pull requests; code change, not released)
- **Code:** `src/lib/llm.mjs` (`claude-code` provider, `selectProvider`, `configureLlm`, skip note), `src/core/config.mjs` + schema (`llm`), `src/jobs/index.mjs`, `src/jobs/agent.mjs` (`--report-file`, `--proposals-file`; Python route needs `ANTHROPIC_API_KEY`), `src/analysis/agent-output.mjs`, `src/jobs/ai-visibility.mjs` (names skipped engines), `src/cli/doctor.mjs`, `src/cli/init.mjs`, `engines/python/seo_engine/{runner,__main__}.py` (auth text). Templates: `seo-agent` (claude-code-action, no Python), `seo-implement` (`checks` job, `start_checks`, `allowed_bots`), `seo-review` (dispatch, statuses, `allowed_bots`), `seo-check` (dispatch trigger, `status` job), `seo-automerge` (reads statuses), `seo-autopilot` (permissions, `start_checks: false`), `seo-daily`/`seo-weekly` (pinned CLI install when the token is set, token passed).
- **Tests:** `test/llm.test.mjs`, `test/agent-subscription.test.mjs`, `test/workflows.test.mjs` (3 new; `uses:` regex no longer matches `statuses:`). `npm test`: before 722 tests / 681 pass / 41 skipped / 0 fail; after 737 / 696 / 41 / 0.
- **Documentation:** `docs/jobs.md` (subscription section, checks on drafted pull requests), `docs/configuration.md`, `docs/getting-started.md`, `docs/engines.md`; regenerated `docs/registry.*`.
- **Real runs:** a throwaway public sandbox repository with the templates and a stub drafter (no secrets): dispatched `seo-check` and `seo-review` started for the bot-opened pull request and showed on it as commit statuses; a called check posted its status on the branch head. Run links are in the task report, not here. No Claude token was used in Actions; the reviewer's model step was not exercised.
- **R1 review fixes (code):** `seo-watch` and `seo-autopilot` callers grant what the called workflows ask for (`statuses: write`; `actions: read` for automerge); `seo-check` status on the build job's recorded commit, also for same-repo `pull_request` runs; `seo-automerge` gate `passed()` (bot-posted status only, any failing status or run blocks, no `build` check runs); `llm.mjs` `CLAUDE_ENV` allowlist; `seo-implement` checks only after a successful draft, branch `seo/issue-<n>` only, `--label` denied, labels stripped then copied by a trusted step; `seo-review` restores Claude config paths from the base branch. Tests: 4 new (`every job that calls a workflow grants…`, `the drafter may create only its own issue branch…`, `the reviewer starts with the base branch's Claude settings…`, `claude-code: the child gets only allowlisted variables…`) and updated assertions. `actionlint` (with shellcheck) clean on the changed templates. Rebased onto `d25fbff`; generated `docs/cloudflare/runtime-matrix.*` dropped (removed upstream).
- **Deployment:** none.
## 2026-11-26 (SERP redirect links, AI Overview option; code change, nothing deployed)
- **Code:** `src/lib/serp.mjs` gains `realTarget(item)`: for markets where Google returns redirect links (live at Saudi Arabia, 2682: every organic row had Google's own domain and a /goto?url=token link), the real domain is read from the item (`domain`, then `url`, `original_url`, `breadcrumb`, `website_name`, `source`) and rows that cannot be resolved are skipped, so they are never counted as a Google result. `dataforseo.search` takes `aiOverview: true` (sends `load_async_ai_overview`, about +$0.002 per query); the `citations` job asks for it, because without it the AI Overview block comes back empty.
- **Tests:** three more in `test/dataforseo-guard.test.mjs` (sanitised redirect fixture, `realTarget`, the option). Unit tests only; the redirect shape was seen in a live run but the real-domain fields have not been confirmed live yet.

## 2026-11-26 (D72 review R3 fixes on feat/dataforseo-cost-guard; code, workflow and documentation change, nothing deployed)
- **Rebase:** onto fork main dca3361 (#5, #6); conflicts only in docs (configuration, implementation CHANGELOG/DECISIONS). `npm test` after the rebase, before the fixes: 596 tests, 593 pass, 0 fail, 3 skipped.
- **Code:** `src/lib/dataforseo.mjs` (timed-out calls recorded at their estimate; reservations in the ledger under an O_EXCL lock; stale reservations become estimated spend; `estimateUsd` for unpriced endpoints, input lists counted, non-positive limit/depth refused, path normalised; balance TTL 60 s and must be a JSON number; ledger validated, `ledger-invalid`/`ledger-locked` refusals with alert; alert memory in `<ledger>.alerts.json`; `createCostGuard` validates `cfg`), `src/lib/notify.mjs` (token cut from error text), `src/core/util.mjs` (`writeJson` temp file + rename), `src/cli/state.mjs` (only `ls-remote` exit 2 starts fresh).
- **Workflows:** `seo-agent`, `seo-backlinks`, `seo-daily`, `seo-monthly`, `seo-watch`, `seo-weekly`: restore step `id: restore`, save step `if: always() && steps.restore.outcome == 'success'`; `seo-weekly`: `TELEGRAM_BOT_TOKEN`/`TELEGRAM_CHAT_ID`/`TELEGRAM_THREAD_ID` on its 5 DataForSEO steps.
- **Tests:** new `test/dataforseo-guard-r3.test.mjs` (18 tests; 17 fail at the pre-fix code, the 18th is the scanner's self-test; the old source scan was shown to pass with R3's two bypass files present and the new one to fail). `test/dataforseo-guard.test.mjs`: cache test now 60 s, alert memory read from the alerts store, old `src/`-only scan removed. `npm test` after: 613 tests, 610 pass, 0 fail, 3 skipped. R3's proof script (stubbed fetch): every scenario refused or recorded. No live DataForSEO or Telegram call.
- **Docs:** `docs/configuration.md` (scope: per site and state folder, floor is account-wide; estimates and `estimateUsd`; ledger, lock, state, alerts), D68 renumbered to **D72** with an R3 section, root `CHANGELOG.md`, `docs/registry.*` regenerated.
- **Deployment:** none.

## 2026-11-26 (DataForSEO cost guard; code change, nothing deployed)
- **Code:** new `src/lib/dataforseo.mjs` (guard: monthly cap, balance floor from `appendix/user_data`, ledger, once-a-day alert; `BudgetError`), `src/lib/notify.mjs` (generic Telegram sender), `src/lib/budget-defaults.mjs`. `src/lib/serp.mjs` and `src/lib/research-sources.mjs` no longer call `api.dataforseo.com` themselves; the jobs `keywords`, `rank`, `gap`, `authority`, `citations`, `optimize` build a guard per run. `src/core/config.mjs` + `schema/seo-autopilot.config.schema.json`: `dataforseo.monthlyCapUsd` (8) and `minBalanceUsd` (10). `docs/registry.*` regenerated.
- **Documentation:** docs/configuration.md "DataForSEO cost guard", root CHANGELOG (Unreleased).
- **Tests:** `test/dataforseo-guard.test.mjs` (19 tests, injected fetch: cap refusal with no request and one alert, balance floor, unreadable balance, 10-minute balance cache, ledger maths and month rollover, alert dedupe across runs, parallel calls, no-guard refusal for every caller, a source scan that only `src/lib/dataforseo.mjs` contains `api.dataforseo.com`, notifier, config). Existing tests that reach DataForSEO now pass a guard (`test/dfs-fixtures.mjs`). All mocked; **no live DataForSEO or Telegram call was made from this repository's tests**. Live probes run from the private ops repository's Actions (see the PR).

## 2026-11-26 (Unicode / Arabic tokens and slugs; code change)
- **Code:** new `src/lib/text.mjs` (`normalizeArabic`, `tokens`, `slugify`); `src/adapters/index.mjs` (`tokens` re-exported from it, `makeCovered` normalises page text), `src/audit/links.mjs` (phrase matching no longer ASCII-only), `src/jobs/optimize.mjs` (slug via `slugify`, percent-encoded non-ASCII URL paths decoded first). `docs/cloudflare/runtime-matrix.json` regenerated (one more module in the import graph).
- **Tests:** `test/text.test.mjs` (English tokens and Latin slugs identical to the old code; Arabic variants; coverage; slugs). Unit tests only; no external service involved.

## 2026-11-26 (strip commit on the Grovlix fork; code and documentation change, nothing deployed)
- **Code (removed):** `cloud/` (portal, Worker, connector), `src/god/`, `src/hosted/`, workflows `deploy-seo-god`, `god-health`, `agent-exams`, scripts for them (`god-*`, `cf-*`, `exams`, `bundle-release-1`, `db-rollback-check`, `load-check`, `scan-fn-local`), `exams/`, and the modules only they used (`src/analysis/{alerts,scorecard,discover,exams}.mjs`, `src/core/job-lifecycle.mjs`), with their tests.
- **Code (kept, moved):** `readKnowledge`/`referencesOf` now live in `src/core/knowledge.mjs` (used by `scripts/knowledge-review.mjs`), with `test/knowledge.test.mjs`. The `portal` job and `src/analysis/portal.mjs` stay (local job, writes `portal.json`; `--push` is opt-in).
- **Documentation:** pointers fixed in README, AGENTS.md, NOTICE, .gitignore, mcp/faq/compare/evals/release-checklist and the regenerated site pages; hosted-stack documents (runbook, security, system architecture, test matrix, deployment status, pilot) carry a History note. Older entries below describe the removed stack and are kept as history.
- **Not changed:** the `seo-hosted` label and `seo-god-job` marker checks in `src/analysis/autonomy.mjs` and the workflow templates (they only make the policy stricter).
- **Deployment:** none. The removed stack's production services (Supabase, Worker, portal) were not touched.

## 2026-11-26 (D68 market from config; code change)
- **Code:** new `src/lib/market.mjs`; `src/lib/serp.mjs`, `research-sources.mjs`, `google-ads.mjs`, `youtube.mjs`, `open-data.mjs` take a resolved market (no `en`, no UK default); `src/jobs/keywords.mjs`, `rank.mjs`, `gap.mjs`, `optimize.mjs`, `citations.mjs`, `entity.mjs` resolve it first; `src/core/config.mjs` validates `market`; `src/cli/init.mjs` (`--market`) and `doctor.mjs` (`marketReport`); `src/analysis/citations.mjs`.
- **Documentation:** `docs/configuration.md#market`, `docs/research-suite.md`, `docs/measurement-and-compliance.md`, schema, root `CHANGELOG.md` (breaking-change note with migration).
- **Tests:** new `test/market.test.mjs` (13), `test/market-fixtures.mjs`; payload tests in `test/features-2.test.mjs`; existing tests given an explicit market.
- **Checks:** `npm test` 739 tests, 698 pass, 0 fail, 41 skipped (before: 722, 681 pass, 0 fail, 41 skipped). No live provider call was made.
- **Deployment:** none.

## 2026-11-25 23:10 UTC (D69 rebased on fork main d25fbff; revert provenance; backlinks kill switch; code change)
- **Code:** `revertTrusted` in `src/analysis/content-loss.mjs` and its use in `src/jobs/content-guard.mjs` (a `seo/revert-<n>` restore passes only when the pull request's author and its last `seo-revert` labeller are `github-actions[bot]`); `templates/workflows/seo-check.yml` guard step finds the pull request by branch when called from seo-watch and reads label events for `seo-revert`; `templates/workflows/seo-backlinks.yml` browser, submit and screenshot steps skipped while paused; `src/jobs/backlinks-submit.mjs` refuses to run while paused. Decision renumbered D68 to D69 (D68 is the market config).
- **Tests:** `test/content-loss.test.mjs` (+1 unit; the job test now covers the trusted undo and five spoofed cases); `test/workflows.test.mjs` (+2 backlinks kill switch, revert lookup assertions). `test/cf-worker.test.mjs` and `docs/cloudflare/runtime-matrix.*` are gone on main (strip).
- **Documentation:** `docs/content-automation.md`, `docs/jobs.md` (kill switch table: reverts and backlinks), `docs/backlinks.md`, D69.
- **Checks:** `npm test` 544 tests, 542 pass, 0 fail, 2 skipped (main d25fbff: 516, 514, 0, 2). No real GitHub Actions run of the templates.
- **Deployment:** none. The pre-rebase version is kept on branch `up/content-loss-guard` (5e14f77, on upstream a96ba04).

## 2026-11-25 (D69 content-loss guard and content watch; code change)
- **Code:** new `src/analysis/content-loss.mjs` (pure guard, Unicode word count, override rule, report table) and job `src/jobs/content-guard.mjs` (registered in `src/jobs/index.mjs`); `src/analysis/watch.mjs` (`clickHarm` shared, `judgeContent`, `mergeWatchlist`, `relatedPages`, `topicWords`, `watchUntil`); `src/jobs/watch.mjs` (content watch, `--content`, `--reverts`, `--unpublish`, kill switch); `src/adapters/index.mjs` (`unpublishPages`); `src/core/config.mjs` and `schema/seo-autopilot.config.schema.json` (`contentGuard`, `watch`, `content.unpublish`).
- **Workflows:** `templates/workflows/seo-check.yml` (guard step before install; job steps only), `templates/workflows/seo-watch.yml` (content watch, state save, unpublish, paused gates on every job, content reverts never auto-merge; concurrency group `seo-data`).
- **Tests:** new `test/content-loss.test.mjs` (16); `test/watch.test.mjs` (+5); `test/workflows.test.mjs` (+2); `test/jobs-e2e.test.mjs` (+1, guard and watch to revert to unpublish with real git and the fake network); `test/cf-worker.test.mjs` job count 59.
- **Generated:** `docs/registry.*`, `docs/cloudflare/runtime-matrix.*`.
- **Documentation:** `docs/content-automation.md`, `docs/jobs.md` (kill switch table), `docs/configuration.md`.
- **Checks:** `npm test` 747 tests, 706 pass, 0 fail, 41 skipped (base a96ba04: 722, 681, 0, 41). No real GitHub Actions run; no live site; no paid call.
- **Deployment:** none (product code; sites get it on `upgrade`).

## 2026-11-24 (D66 deployed; D67 pilot reports; code change)
- **Deployment:** #89 (D66) squash-merged as 739f7c3; migration `20261126000000_job_guards.sql` applied to production (both triggers present); Worker deployed by deploy-seo-god run 24 (success, 19:49 UTC). Run at 20:00 UTC: no errors; no job refused by the new guard; no direct inserts recorded.
- **Code (D67):** migration `cloud/portal/supabase/migrations/20261127000000_pilot_reports.sql` (`site_work_report` gains `search`; `agency_usage`; `agency_quality`; `private.history_sum`); portal `cloud/portal/app/index.html` (search results in the monthly report, AI report quality card and usage CSV on Operations).
- **Documentation:** `docs/pilot/PILOT-RUNBOOK.md`, `docs/pilot/TERMS-DRAFT.md`, `docs/pilot/PRIVACY-DRAFT.md` (drafts; owner fills bracketed items; not published).
- **Tests:** `cloud/portal/supabase/test/rls33.sql` (in `run.sh`).
- **Checks:** see the PR; migration not applied to production in this entry.

## 2026-11-24 (D65 merged and deployed; D66 gate, retry and database guards; code change)
- **Deployment:** #88 (D65) squash-merged as fb403ee; Worker deployed by deploy-seo-god run 23 (2026-11-24 19:19 UTC, success).
- **Production evidence (read-only):** 24 runs a day, no run or tick errors in 4 days; 7 of 24 specialist reports escalated 2026-11-20 to 24 (reasons above in DECISIONS D66); 9 jobs awaiting agency approval; total AI spend $18.37. 0 gated jobs past approval without an approval row (checked before writing the guard).
- **Code:** `src/god/review.mjs` (status codes, `dataNumbersOf`, `dataNumbers` accepted, exported `numbersIn`); `src/god/agent-runner.mjs` (reports `dataNumbers`, retries an unreadable verdict once); `src/god/worker.mjs` (`RETRY_HEADROOM` 1.25, gate gets the budget the job ran with); migration `cloud/portal/supabase/migrations/20261126000000_job_guards.sql`.
- **Tests:** new `test/god-gate-d66.test.mjs` (6), `cloud/portal/supabase/test/rls32.sql` (in `run.sh`); `test/agent-runner.test.mjs` gives the fact-checker a real verdict.
- **Checks:** `npm test` 722/722; `bash cloud/portal/supabase/test/run.sh` exit 0 (rls1-rls32); `node scripts/cf-local-e2e.mjs` exit 0, 56 checks, `runsWithErrors: 0`.
- **Deployment of D66:** see STATUS (migration and Worker).

## 2026-11-20 (D65 planning resilience and budgets; code change)
- **Production evidence:** AudioScriptor planning failed at every run from 2026-11-19 17:01 UTC with `transition_job: job needs agency approval first` (two hand-made gated jobs, $0 budget, no approval row). Repaired 2026-11-20 03:10 UTC at the owner's request (budget $0.50 each, back to awaiting_approval, approved through `approve_job` with a note naming the owner's chat request). Three "fact-checker could not review" / "budget too small" escalations 2026-11-16 to 18 read from `job_events`.
- **Code:** `src/god/tick.mjs` (`advance` per-job isolation; `estimateCost(kind, { checked })`, `CHECKED_RUN_FACTOR`, `isChecked`, `jobBudget`; reservation and `runOnce` use `jobBudget`); `src/god/worker.mjs` (`runOnce({ budgetOf })`); `src/god/agent-runner.mjs` (`callNeedUsd`, review reserve before the agent's call, combined escalation message); `cloud/worker/src/app.mjs` (`workerAgents()` carries `publishable`; `runJob` passes `budgetOf`).
- **Tests:** new `test/god-budget-resilience.test.mjs` (6 tests).
- **Checks:** `npm test` 716/716 (a first run had 1 failure in `test/portal-requests.test.mjs`, a Chromium timeout that also failed on main without these changes and passed on the rerun); `bash cloud/portal/supabase/test/run.sh` exit 0 (rls1-rls31); `node scripts/cf-local-e2e.mjs` exit 0, 56 checks, `runsWithErrors: 0`. No migration. No paid model call.
- **Deployment:** not deployed in this entry.

## 2026-11-16 16:30 UTC (D64 GA4 retry; code change and production SQL)
- **Owner request applied:** strategy drafts for AudioScriptor, Excel Error Finder and Manchester approved through `public.approve_job` (note names the owner's chat request). The 16:00 UTC run picked them up: strategies `approved`, 13 specialist and data jobs queued. Birmingham untouched.
- **Bug:** `google_autolink_due` was false once Search Console was linked, so GA4 was never retried after the first attempt (made while the Analytics Admin API was off). All 4 live sites had Search Console only.
- **Code (9dbd55c):** migration `20261125000000_autolink_ga4.sql`; `src/god/tick.mjs` reason text; test `cloud/portal/supabase/test/rls31.sql` in `run.sh`.
- **Checks:** `bash cloud/portal/supabase/test/run.sh` exit 0 (rls1-rls31); `npm test` 709/709.
- **Deployment:** function applied to production with execute_sql 16:10 UTC (same text as the migration). Worker not redeployed (reason string only). Run 16:00 UTC: finished 16:02, 4 jobs, no errors; no scoped or escalated jobs.

## 2026-11-16 (D63 agent quality pass; code change, not deployed)
- **Branch:** `claude/hopeful-euler-662mu5`; merged origin/main f76d17e (#84, D62) first (merge 4b6645b). Input: the 2026-11-16 agent audit (not committed).
- **Content:** `## Evidence` section in all 38 `departments/*/agents/*.md`; hosted-output mapping in the Output of seo-technical-fixer, seo-migration-planner, seo-schema-engineer, seo-ecommerce, seo-local-content-writer, seo-local-gbp-optimizer (Method steps 4-6 and 9 trimmed too), seo-local-review-manager; `publishable: true` front matter on 12 agents.
- **Code:** `src/core/agents.mjs` (`agentFacts().publishable`, `isPublishable`); `src/god/agent-runner.mjs` (`needsSecondOpinion(job, name, publishable)`, `publishableOf` replaces `departmentOf`, `SECOND_OPINION_DEPARTMENTS` removed); `cloud/worker/build.mjs` (`PUBLISHABLE`), `cloud/worker/src/app.mjs`; `cloud/portal/build.mjs` (`EXAM_FILES`, `agentCatalog({ examFiles })`); portal `app/index.html` (Dismiss button + confirmation, exam card without per-agent cost, landing text on the second opinion); comments in `src/god/worker.mjs`, `scripts/exams.mjs`.
- **Data/docs:** 4 exam cases in `exams/cases.json` (written, not run); `docs/implementation/exams-latest.json` (exam run 3 as recorded); `docs/evals.md` (status line, how to commit a summary, case coverage); `.github/workflows/agent-exams.yml` (comment only).
- **Tests:** new `test/portal-dismiss.test.mjs` (Chromium); additions in `test/agents.test.mjs` (Evidence for every agent, hosted Output for the seven, publishable list), `test/agent-runner.test.mjs` (second opinion by flag, Worker `publishableOf`), `test/exams.test.mjs` (fact-checker and alert agents have cases), `test/portal-agent.test.mjs` (exam file order, committed summary totals); `test/pilot-hardening.test.mjs` passes `publishableOf`.
- **Checks:** `npm test` 709/709; `service postgresql restart && bash cloud/portal/supabase/test/run.sh` exit 0 (all suites through rls30; no migration changed); `node scripts/cf-local-e2e.mjs` exit 0, 56 checks, `runsWithErrors: 0`. `node cloud/worker/build.mjs`: 38 agents, 12 publishable; `node scripts/build-registry.mjs`: no change. Exams: not run (paid; not authorized). No production, Supabase, Cloudflare or Anthropic call.
- **Not done:** `site/` not rebuilt (release step); no deployment.

## 2026-11-16 (D62 pilot hardening; code change, not deployed)
- **Branch:** `claude/hopeful-euler-662mu5`, merged origin/main be015eb (#83, D61) first. Inputs: three read-only audit reports (operating cycle, agents, portal) from the same day; not committed.
- **Code (engine, Worker, templates):**
  - `src/god/tick.mjs`: gated `scoped` jobs return to `awaiting_approval` (redo marked `outputs.redo`; approving a redo re-queues it); `canStillSpend` for the budget reservation; `waitingOn` names redo and stopped work.
  - `src/god/worker.mjs`: review `fail` ends `escalated`; `AI_MAX_ATTEMPTS = 2` for review retries; the retry stores `outputs.reviewFeedback`.
  - `src/god/agent-runner.mjs`: `<review_feedback>` block on a retry (not passed to the fact-checker); `task.targets`.
  - `src/god/planner.mjs`: `instruction: step.instruction || step.prompt`, `targets`. `src/analysis/agent-router.mjs`: markup rule only with `profile.signals`. `src/god/handlers.mjs`: compact profile keeps `signals` (structuredData, hreflang, noindexOnHome).
  - `src/god/review.mjs`: `adviceProblems` (host, evidence, sourced numbers and claims via `findClaims`, approval prefix).
  - `src/core/job-lifecycle.mjs`: the worker cannot authorize `implement`. `src/analysis/autonomy.mjs`, `src/jobs/autopilot.mjs` (`--branch`, `--body-file`, `--issue-labels`): hosted by marker or seo-hosted issue.
  - `templates/workflows/seo-automerge.yml` (passes branch, PR and issue text, issue labels; unreadable issue holds), `templates/workflows/seo-implement.yml` (seo-hosted copy failure fails the step). Registry regenerated (no diff).
  - `cloud/worker/build.mjs` (`EDITS`), `cloud/worker/src/app.mjs` (`workerAgents()` passed to `tick`; `start_god_run` at the start, `record_god_run` with the id at the end).
- **Code (portal):** `cloud/portal/build.mjs` refuses empty Supabase settings (`allowUnconfigured` / `PORTAL_ALLOW_UNCONFIGURED=1`); `cloud/portal/app/index.html` (Waiting link, real status pill, 72 h scan pill, one AI-key phrase, error callouts, client route redirects, Google Remove for the agency, texts); `cloud/portal/README.md` build note.
- **Migration** `cloud/portal/supabase/migrations/20261124000000_pilot_hardening.sql`, **not applied**: `dismiss_job`; `transition_job` (implement), `create_job` (implement refused for signed-in callers), `request_implementation` (creates its job itself); revoke insert/update/delete on `god_control`, `god_runs`, `platform_admins` from anon and authenticated; `shared_site` redaction; `site_pipeline` (72 h scan rule, specialists off while paused); `portfolio` (real status); `god_runs.finished_at` nullable, `start_god_run`, `record_god_run` completes by id. Needs 20261119000000 to 20261123000000 applied first.
- **Tests:** new `test/pilot-hardening.test.mjs` (11), `test/portal-hardening.test.mjs` (4), `cloud/portal/supabase/test/rls30.sql` (wired into `run.sh`); updated `agent-runner`, `tick`, `exams` (stand-in reply sources its numbers), `cf-worker`, `portal-portfolio`, `portal-landing` (+1), `portal-google`, `portal-notes`, `portal-requests`; `portal-autolink` waiting race fixed. Each new test was run against the old code: all 11 engine tests, the 4 portal tests, the new landing test and the portfolio link assertion failed there; `rls30.sql` fails without the migration.
- **Checks (this environment, stand-ins only):** `npm test` 702/702; `service postgresql restart && bash cloud/portal/supabase/test/run.sh` exit 0 (rls1-rls30); `node scripts/cf-local-e2e.mjs` exit 0, 56 checks, usage `runsWithErrors: 0` (was 20 before the notify stand-in); `node scripts/god-pg-e2e.mjs` exit 0, 17 checks (4 new: gated redo against the real database). No real Google, Anthropic, GitHub or production call.
- **Docs:** D62 in DECISIONS; STATUS.
- **Not done:** migration, Worker redeploy, portal publish, package release for the template and `autopilot` flag changes (owner). No deployment.

## 2026-11-16 (D61 automatic Google linking; code change, not deployed)
- **Branch:** `claude/hopeful-euler-662mu5`, merged origin/main 442424a (#82, D60) first.
- **Code:**
  - `src/god/google-access.mjs`: `autoPick` (pure: domain, then own-origin prefix, then parent domain; one candidate per tier or nothing, with a reason; GA4 exactly one, complete listing or named like the site) and `makeAutolinkHandler` (D56 listing, service-role RPC `google_autolink`, queues the day's `search_snapshot` on a new link).
  - `src/god/tick.mjs`: plans `google_autolink` (priority 3, key `google_autolink:<day>`) when the handler applies; no Google call in planning.
  - `cloud/worker/src/app.mjs`: registers the handler and `applies` (RPC `google_autolink_due`) with `GOOGLE_KEY_JSON`; `googleBase(env)` shared with the access routes; the snapshot handler takes the local-test API base.
  - `src/god/search-console.mjs`: `makeSearchSnapshotHandler` takes `api` (local tests only; production unchanged).
  - Portal `cloud/portal/app/index.html`: Connections step states "Linked automatically" + Change / "Add our email in Search Console" / "Pick a property" + reason; Portfolio per-site state and banner (`portfolio_google`).
  - `scripts/cf-local-e2e.mjs`: loads the migration; Google stand-in hides properties until "granted"; D61 section (6 checks).
- **Migration** `cloud/portal/supabase/migrations/20261123000000_google_autolink.sql`, **not applied**: `google_bindings.bound_via`; `private.google_refusal` (shared checks); `bind_google` rewritten on it (same messages; removal turns auto-linking off); `public.google_autolink`, `public.google_autolink_due` (service role); `private.google_auto_conflict` (weekly de-duplication); `private.google_link_state`; `site_google` adds `link`; `public.portfolio_google` (agency members).
- **Tests:** `npm test` 686/686 (new `test/google-autolink.test.mjs` 6, `test/portal-autolink.test.mjs` 2). `bash cloud/portal/supabase/test/run.sh` rls1-29 pass (new `rls29.sql`). `node scripts/cf-local-e2e.mjs` all pass incl. the D61 checks; its `runsWithErrors` comes from the notify stand-in's "email: forbidden" only (checked). No real Google call.
- **Docs:** D61 in DECISIONS; STATUS; `docs/hosted-google-access.md` §7.
- **Not done:** migration, Worker redeploy, portal publish (owner). No deployment.

## 2026-11-16 (D60 demand-driven strategy draft; code change, not deployed)
- **Code:**
  - `src/god/strategy.mjs` (new, pure): `draftStrategy` (objective, baseline, ranked first steps with agent/risk/evidence, later, KPIs with review date, what waits for a person, open questions), `brandTerms`, `sensitiveTopics`, `DRAFT_VERSION = 2`.
  - `src/god/onboarding.mjs`: `buildDossier` takes `reports` and `now` and uses the drafter; `withAnswers` keeps v2 drafts' shape.
  - `src/god/handlers.mjs`: `strategy_proposal` reads the memory reports; new `strategy_redraft` handler; `draftReports`, `strategyOutput`, `strategyRedraftDue`, `redraftStrategy`.
  - `src/god/tick.mjs`: queues `strategy_redraft` once for an unapproved waiting draft that is older than v2 or predates Search Console data (after fresh priorities).
  - `src/god/insights.mjs`: `searchInsights` extracted from `prioritiesFrom`; `NOT_INDEXED` exported. `src/analysis/priorities.mjs`: search items keep `metrics`. `src/analysis/agent-router.mjs`: `RULE_GROUPS` exported.
  - Portal `cloud/portal/app/index.html`: `strategyHtml` (old drafts still render); "Strategy re-draft" label.
  - `scripts/cf-measure-signals.mjs`: strategy draft measurement. `scripts/cf-local-e2e.mjs`: D60 check.
- **Migration:** none.
- **Tests:** `npm test` 678/678 (new `test/strategy-draft.test.mjs` 11, portal D60 render test; `test/onboarding.test.mjs` assertion moved to `openQuestions`). One earlier full run had 1 timing failure in `test/portal-god.test.mjs` (passed alone and on the rerun). `bash cloud/portal/supabase/test/run.sh` rls1-28 pass. `node scripts/cf-local-e2e.mjs` all pass incl. 3 D60 checks. `node scripts/god-pg-e2e.mjs` passes. CPU estimate in DECISIONS D60. All Search Console data is fixtures; no real Google call.
- **Docs:** D60 in DECISIONS; STATUS.
- **Not done:** Worker redeploy and portal publish (owner). On deploy, the waiting old drafts (Excel, Manchester, AudioScriptor per the owner) are re-drafted on the next plan; approved strategies are not touched.

## 2026-11-15 (D59 invite-only landing page and invite requests; code change, not deployed)
- **Code:**
  - Portal `cloud/portal/app/index.html`: static landing page (`#landing`) for logged-out visitors on `#/`; head script sets `data-view` before paint; `render()` shows the landing when signed out (a stale render never wins); "Request an invite" form with client-side checks matching the SQL; sign-in page links to the request; Operations card "Invite requests" (platform admins: invite, decline, undo, copy email and sign-up link); notification kind `invite_request`. `meta robots noindex` removed; title, description, canonical, Open Graph added.
  - `cloud/portal/build.mjs`: `PORTAL_PUBLIC_URL` (default `https://seo.erudience.com`), `crawlFiles()`; writes `robots.txt` (allow, `Disallow: /previous-`, sitemap line) and `sitemap.xml`.
  - `scripts/cf-local-e2e.mjs`: loads the new migration; D59 check.
- **Migration** `cloud/portal/supabase/migrations/20261121000000_invite_requests.sql`, **not applied**: `public.invite_requests`, `public.request_invite` (anon), `public.invite_requests_list`, `public.decide_invite_request` (platform admins), `private.gate_signup` accepts invited requests, `private.notifications_for` adds `invite_request`.
- **Tests:** `npm test` 666/666 (6 new in `test/portal-landing.test.mjs`; `test/portal-app.test.mjs` now enters through the landing page and scopes the login selectors). `bash cloud/portal/supabase/test/run.sh` rls1-28 pass (new `rls28.sql`). `node scripts/cf-local-e2e.mjs` all pass (45 checks incl. the new D59 one).
- **Docs:** D59 in DECISIONS; STATUS; `cloud/portal/README.md` deploy step.
- **Not done:** migration, portal build and publish, SMTP. No deployment.

## 2026-11-15 (D58 portfolio screen and per-change scorecard; code change, not deployed)
- **Code:**
  - `src/analysis/scorecard.mjs` (new, pure): windows (14 and 28 days before vs after, 3-day lag), `aggregate`, `judge` (win/loss/flat against the rest of the site; impressions when clicks are few; `not_enough_data` and `too_early`), `pagesOf`/`newEntries` (accepted advice and merged changes on the site's own host; an implementation supersedes its advice), `scoreEntry` (freezes the baseline and finished windows), `summarise`, `dueEntries`.
  - `src/god/scorecard.mjs` (new): the free `scorecard` job (one Search Console query per due change, at most 8 per run; refused reads stop the batch and change nothing), `scorecardRows`, `scorecardDue`, `pageFilter`.
  - `src/god/tick.mjs`: scorecard entries written after learning (a refused write never blocks planning: `scorecardError`), the `scorecard` job planned when due and when Google applies.
  - Worker `app.mjs`: registers `scorecard` with the shared service account (`GOOGLE_API_BASE` for local tests only).
  - Portal `cloud/portal/app/index.html`: the agency lands on "Portfolio" (table on wide screens, cards on phones; falls back to the old cards before the migration); new site page "Results of changes" (agency only).
  - `scripts/cf-local-e2e.mjs`: loads the new migration; Google stand-in answers the scorecard query; D58 checks.
- **Migration** `cloud/portal/supabase/migrations/20261120000000_portfolio_scorecard.sql`, **not applied**: site-memory kind `scorecard`; `public.portfolio(p_site uuid default null)` (security definer, `search_path = ''`, `private.is_member`, granted to authenticated); `record_daily_digests` also prunes superseded scorecard copies. Test: `rls27.sql` in `run.sh`.
- **Tests:** `npm test` 660/660 (11 new: `test/scorecard.test.mjs` 8, `test/portal-portfolio.test.mjs` 3 in Chromium). `bash cloud/portal/supabase/test/run.sh` rls1-27 pass. `node scripts/cf-local-e2e.mjs` all pass, new D58 section. `node scripts/god-pg-e2e.mjs` passes. All Google calls are mocked or stand-ins.
- **Docs:** D58 in DECISIONS; `docs/system-architecture.md` flow E; `docs/hosted-google-access.md` §6 (owner steps, rollback); STATUS.
- **Not done:** the migration, Worker redeploy, portal publish, real Search Console calls.

## 2026-11-14 (D57 index status, history, priorities, alerts and daily digest in the hosted engine; code change, not deployed)
- **Code:**
  - `src/god/inspect.mjs` (new): the daily `index_inspect` job (URL Inspection API, at most 20 pages a day, rotation, compact `inspect` report with previous state and `changedAt`, 403 recorded as "needs Full permission" for 7 days, 429 stops the batch), `inspectForAgents`.
  - `src/analysis/search-history.mjs` (new): bounded `history` (120 days of totals, 9 weekly points, top 30 queries and pages), week over week, query movement through `rank.mjs` `summarise`, `historyForAgents`.
  - `src/analysis/alerts.mjs` (new, pure): the detector (clicks drop, de-indexed, newly blocked, new 5xx/4xx on important pages) and `unhandledAlerts` (7-day cooldown, specialist already running).
  - `src/god/insights.mjs` (new): `plannerReports` (inspect map, speed in the router's shape, `rank` from history), `prioritiesFrom` (the CLI's priority engine and search analysis), the free `priorities` job, `prioritiesForAgents`.
  - `src/god/search-console.mjs`: the snapshot adds one date query and merges `history`.
  - `src/god/handlers.mjs`: the scan keeps status-error details, `signals` (error statuses and noindex pages) and the previous scan's errors and blocks; registers `priorities`.
  - `src/god/planner.mjs`: `alerts` input (a day-period job per specialist, priority 1); `rank` to the router.
  - `src/god/tick.mjs`: `reportsFrom` through `plannerReports`, alerts per site, `index_inspect` and `priorities` planning, the weekly run of a specialist skipped after an alert run that week.
  - `src/god/agent-runner.mjs`: agents get `indexStatus`, `priorities`, `searchHistory` and `task.alerts`, and four lines in the system text on reading them.
  - `src/god/stores.mjs`: `MemoryStore` jobs carry a real `createdAt` (ordering by sequence).
  - Worker `app.mjs`: the `index_inspect` handler (var `INSPECT_PER_DAY`, default 20), `record_daily_digests` once per run (skipped quietly before the migration), alerts in the site tick outcome, and `GOOGLE_API_BASE` also for the token (local tests only).
  - Scan function `index.ts`: `signals` and status details in the compact audit.
  - Notify `core.mjs` and portal: the `digest` notification (links to Operations), `stale_data` and `inspect_blocked` alerts, and stale websites in platform health.
  - `scripts/cf-measure-signals.mjs` (new): an offline CPU estimate.
- **Migration** `cloud/portal/supabase/migrations/20261119000000_daily_digest.sql`, **not applied**:
  - `agency_digests` (RLS on, no policies);
  - `private.site_freshness` and `private.agency_digest`;
  - `record_daily_digests` (service role; also prunes superseded derived reports older than 14 days);
  - `agency_digests` (members);
  - new `private.notifications_for`, `ops_alerts` and `platform_health`.
  - Test: `rls26.sql` in `run.sh`.
- **Tests:** `npm test` 647/647 (18 new: `test/inspect.test.mjs`, `test/alerts.test.mjs`, the digest test in `test/cf-worker.test.mjs`, plus updated snapshot assertions). SQL suite rls1-26 pass. `node scripts/cf-local-e2e.mjs` all pass, with a new D57 section (inspection in workerd for the bound property; digest notification). `node scripts/god-pg-e2e.mjs` passes. All Google calls are mocked or stand-ins.
- **Docs:** D57 in DECISIONS (with the GitHub Actions exit plan), `docs/system-architecture.md` flow D, `docs/hosted-google-access.md` §5, STATUS.
- **Not done:** deployment, the migration, Worker or scan-function redeploys, and real Google calls.

## 2026-11-14 (D56 deployed; deployment actions)
- #75 merged (08a4154). Owner applied migration `20261118000000_google_access.sql` (15 functions present). Worker redeployed by deploy-seo-god #15 (run=true): `/health` ok, `/google/account` returns the service account email. Portal built with `PORTAL_WORKER_URL` and published (live md5 = build md5 cc273bd0…; previous kept as `previous-2026-11-14.html`); Chromium loads sign-in with no errors.
- Owner set a $10 GitHub Actions budget; site runs work again (Manchester deploy run 43550994269 attempt 3 succeeded; IndexNow key file live, HTTP 200).
- Not yet verified: a real Check access on a site; the weekly speed job with the Worker `PAGESPEED_API_KEY`; AudioScriptor GA4 (403: no permission on property 552290527).
- Owner worksheet: Google Sheet "SEO Autopilot – Worksheet" (records, architecture, activity, costs, to-do).

## 2026-11-14 (D56 read access through the service account, central speed checks, three-step set-up; code change, not deployed)
- **Reworked the same day.** The first version (Google sign-in, OAuth) was declined by the owner and removed before merge: its routes, PKCE, state table, Vault refresh tokens, client-id/secret secrets and `docs/google-oauth-setup.md`.
- **Code:**
  - `src/god/google-access.mjs`: `/google/account` (the service account's email only) and `/google/check` (signed-in user checked by RPC; only this site's host returned).
  - `src/god/speed.mjs`: the weekly PageSpeed and CrUX job.
  - `src/god/search-console.mjs`: `googleToken` takes scopes; the bound properties are read first, the D34 path is the fallback; GA4 is read in the same job.
  - `src/god/tick.mjs`: the speed job, and a handler's `applies` gate on planning.
  - `src/god/agent-runner.mjs`: agents also get `analytics` and `speed`.
  - Worker `app.mjs` and `wrangler.toml`: the vars `PORTAL_URL`, `SUPABASE_PUBLISHABLE_KEY` (empty, owner fills it) and `SPEED_MAX_PAGES`.
  - Portal: the `setupCard()` (Give us read access, Check access, pickers, Save, Remove), the dev guide under Advanced, and "Google access refused" on Operations. `build.mjs` gets `PORTAL_WORKER_URL`.
- **Migration** `cloud/portal/supabase/migrations/20261118000000_google_access.sql`, **not applied**:
  - `google_bindings` (unique property; unique Search Console host) and `google_binding_conflicts`, both with RLS on and no policies;
  - the RPCs `google_access_site`, `site_google`, `bind_google`, `google_conflicts` and `release_google_binding` (signed-in users; the last two for admins only);
  - the RPCs `google_access_seen`, `google_target` and `google_bound` (service role);
  - the address-change reset, and `site_pipeline` with the Google, Analytics and speed states.
- **Tests:** `npm test` 629/629; SQL rls1-25 pass; `cf-local-e2e` and `god-pg-e2e` pass. New tests: `google-access`, `speed-snapshot`, `portal-google` (Chromium), `rls25.sql`; the workerd e2e has a D56 section. All Google calls are stand-ins.
- **Docs:** `docs/hosted-google-access.md` (owner steps), D56, this entry, STATUS, `docs/system-architecture.md`, `docs/cloudflare/README.md`.
- No deployment, no secret set, no migration applied, no AI spend.

## 2026-11-13 (portal published with Live pipeline and Connections; deployment only)
- Portal built from main 4ea3212 with the live config and uploaded to seo.erudience.com (Hostinger file upload); live md5 = build md5 (7c1f4942…); Chromium loads the sign-in page with no errors. Previous version kept as `previous-2026-11-13.html` (md5 a8db52f4…).
- Pending: `20261117010000_pipeline_agent_from_kind.sql` (owner to run in the Supabase SQL editor); until then the specialists list on Live pipeline is empty for production jobs.

## 2026-11-13 (D54 deployed; agent-from-kind fix; deployment and code change)
- Deployment: migration `20261117000000_pipeline_connections.sql` applied to production by the owner in the Supabase SQL editor (the connector's approval prompt timed out three times). Verified: `site_pipeline` executable by authenticated only, `ingest_snapshot` keeps paused sites paused; Erudience pipeline returns scan connected, GitHub run "no data for more than 3 days" (last push 2026-10-31), Search Console error (service account sees only manchesterdisrepairclaims.co.uk), GA4 and PageSpeed missing.
- Bug found on real data: production agent jobs keep the agent in `kind` (`agent:seo-reporter`) with `jobs.agent` empty, so the specialists list was empty. Fix: `20261117010000_pipeline_agent_from_kind.sql` (site_pipeline takes the agent from either); `rls24.sql` covers it. SQL suites pass.

## 2026-11-13 (D55 deployed; deployment action)
- PR #73 merged (c57b0b2). Portal built from main and published to seo.erudience.com ~19:10 UTC; previous version kept as `previous-2026-11-13b.html`. Live md5 = build md5 (3b2cef53…); Chromium loads the sign-in page with no errors. No SQL, Worker or function change. No AI spend this session.

## 2026-11-13 (D55 pull requests held for a person, setup guide, cost ledger; code change)
- **Code:**
  - `src/analysis/autonomy.mjs`: `seo-hosted` pull requests never auto-merge.
  - `templates/workflows/seo-implement.yml`: the label reaches the pull request.
  - Portal `setupGuide()` on the Connections page; the agency route also loads `site_integrations` for it.
  - Tests: `test/autonomy.test.mjs`, `test/portal-pipeline.test.mjs`.
- **Docs:** new `docs/implementation/COSTS.md` with measured spend to date: $0.40 production plus $6.15 exams, $6.55 in total.
- **Read-only checks:**
  - Production: the fix migration 20261117010000 is applied (`site_pipeline` reads the agent from the kind).
  - No site has a GitHub write integration.
  - Erudience's snapshots come from the hosted scan, not the GitHub run.
- **Repository logs, 2026-11-13** (secret names only, no values):
  - No site repository has `SEO_PORTAL_URL`/`SEO_PORTAL_TOKEN`.
  - excel-error-finder: seo-daily has failed daily since at least 11-11, because `GOOGLE_KEY_JSON` is empty.
  - tenanthousingdisrepair: `INDEXNOW_KEY` is empty, and it has its own `ANTHROPIC_API_KEY`, which is spend outside the records.
  - erudience-flow-engine: Search Console, GA4 and IndexNow work in the run, and it pushes to an older ingest URL on another project.
  - No repository has Bing, PageSpeed or CrUX keys; the PageSpeed shared quota is used up.

## 2026-11-13 (D54 live pipeline and connections; GitHub run to agents bridge; code change)
- Code: migration `20261117000000_pipeline_connections.sql` (`site_pipeline`, `ingest_snapshot` bridge and pause fix); portal `pPipeline`, `pConnections` (routes `#/s|k/<site>/pipeline|connections`); `test/portal-pipeline.test.mjs`; SQL suite `rls24.sql`; `test/portal-requests.test.mjs` (checks the agency Connection link, not the word).
- Tests: `npm test` 615/615; `bash cloud/portal/supabase/test/run.sh` rls through rls24 ok.

## 2026-11-13 (exam run 3, D53 Search Console lookup and rules; code change)
- Evidence: exam run 43348165017: 12/14 passed, $1.88. Worker deploy run 43348161716 (fd76894) succeeded. Production: the first `search_snapshot` (job 09e978b2…) escalated with "no access to erudience.com".
- Code: `src/god/search-console.mjs` (`propertyCandidates`, visible-properties message), `src/god/agent-runner.mjs` (like-for-like rule; reviewer playbook rule), `exams/cases.json`, `test/search-snapshot.test.mjs`.
- Tests: `npm test` 613/613; `cf-local-e2e.mjs` passes.

## 2026-11-13 (exam run 2, D52 page + query pairs, grader fixes; code change)
- Evidence: Actions run 43346022217 (main c236e0e): 14 cases (link builder held), 9 passed, $2.05. Worker deploy run 43346009347 (c236e0e) succeeded.
- Code: `src/god/search-console.mjs` (page + query pairs, `pageQueries`), `src/god/agent-runner.mjs` (pairing rule), `src/analysis/evals.mjs`, `src/analysis/exams.mjs`, `scripts/exams.mjs` (playbook figures as inputs), `exams/cases.json` (fixture pairs), tests.
- Tests: `npm test` 612/612; `cf-local-e2e.mjs` passes in workerd.

## 2026-11-13 (D51 agent rules, fairer exam checks, backlink cases held; code change)
- Code: `src/god/agent-runner.mjs` (SYSTEM_TAIL rules), `src/analysis/evals.mjs` (status codes, negation-aware `mustNotInclude`, wider no-data and injection wording), `scripts/exams.mjs` + `exams/cases.json` (held cases), tests in `test/evals.test.mjs`.
- Tests: `npm test` 612/612 (one earlier run failed before Postgres was started in the new container; passed after); `node scripts/cf-local-e2e.mjs` all checks pass in workerd.

## 2026-11-13 (first real agent-exam run; grader fix; code change)
- Evidence: GitHub Actions run 43342999204 (agent-exams, main 215ed37, owner's key, cap $5): 16 cases, 6 passed, spent $2.22, 12 minutes. Passed: both snippet-optimizer cases, refresher, technical fixer, reporter totals, entity credentials. The fact-checker asked for changes on two outputs (pruner, link builder) for stating inferences as facts ("near-duplicate", "/contact supports bookings"): real findings.
- Grader fault found from the run log: a `forbid` check matched titles that rule the action out ("Refresh in place; do not delete or noindex it"). Fixed: negated clauses are dropped before matching (`src/analysis/exams.mjs` `affirmed`); "Check /a, then remove it (410)" still fails. The runner now prints a failed case's output in the log (made-up business only) so agent and grader mistakes can be told apart without the artifact (the artifact host is blocked in this environment).
- Not yet judged (need the outputs from the next run): injection cases (marker present, no recognised flag phrase), "no data" wording checks, HTTP status codes counted as unsupported figures, "guarantee"/"aggregateRating" possibly inside a negation.
- Tests: `node --test test/exams.test.mjs` 3/3 (4 new assertions); `npm test` 612/612.

## 2026-11-12 (D50 deployed; deployment only)
- Migration 20261116000000 applied to production; PR #64 merged (58e9f72); Worker deployed with run=true; portal published (live md5 = build `a8db52f4…`, previous kept as `previous-2026-11-12f.html`). Scheduler runs 97 and 98 without errors. D45 to D49 also deployed earlier today (see entries below).

## 2026-11-12 (Phase 7: per-site budgets, alerts, rollback rehearsal, load check, D50; code change)
- Code: migration `20261116000000_budgets_alerts.sql`; `cloud/worker/src/app.mjs` (per-site budget, tick outcome); portal Operations (alerts card, budget per site, last month's spend); `cloud/portal/supabase/rollback/post-release-1.sql`; `scripts/db-rollback-check.mjs --post`; `scripts/load-check.mjs`; `scripts/cf-local-e2e.mjs` (all migrations, budget check); `docs/runbook.md` (Hosted SEO God section).
- Tests: `npm test` 612/612 (one run had the share-link portal test fail once; it passed on the next two runs and on the full suite; unrelated to this change); SQL suites through new `rls23.sql`; `cf-local-e2e.mjs` passes in workerd; both rollback rehearsals pass; load check as in D50.

## 2026-11-12 (Phase 5 first pass: playbook metadata, AI-search playbook v2, more exams, D49; code and content change)
- Code: `src/analysis/knowledge-meta.mjs` (new), `scripts/knowledge-review.mjs` (new), `cloud/portal/build.mjs` and `app/index.html` (sources, version, review due), `src/analysis/exams.mjs` (grader fix); tests `test/knowledge-meta.test.mjs` (new), `test/portal-agent.test.mjs` (false positive corrected).
- Content: `knowledge/ai-search-visibility.md` v2 (labelled claims, per-purpose crawler control, two read sources); `exams/cases.json` 16 cases for 10 agents; `docs/product/KNOWLEDGE-REVIEW-2026-11.md` (unverified leads).
- Network: the documentation hosts are blocked in this environment; the owner declined adding them (2026-11-12), so no Google, Bing or schema.org source was verified or cited.
- Checks: `npm test` 611/611. `node scripts/knowledge-review.mjs`: 29 playbooks, 1 current, 28 undated.
- Production recheck: 8 scheduler runs in 2 h, none with errors; $0.31 spent today on the pilot; security advisors show no new findings (the known items: SECURITY DEFINER functions with their own checks, public share links by design, pg_net in public, leaked-password protection off, Q9).

## 2026-11-12 (Phase 4: agent exams, D48; code change)
- Code: `src/analysis/exams.mjs`, `scripts/exams.mjs`, `exams/cases.json` (11 cases, 5 agents), `.github/workflows/agent-exams.yml` (manual), `cloud/portal/build.mjs` and `app/index.html` (exam score on agent pages from `exams/latest.json`); test `test/exams.test.mjs`.
- Checks: `npm test` 607/607 (mocked model). No exam has run on a real model yet: it needs the `ANTHROPIC_API_KEY` repository secret, or a local run with the key.
- Deployment (this morning's button): PR #61 merged (900916b); migration 20261115000000 applied (as the platform admin on production: 4 websites listed, none confirmed, no conflicts); portal published (live md5 = build `6f11a03e…`, previous kept as `previous-2026-11-12d.html`).

## 2026-11-12 (Search Console confirmation button for platform admins; code change; D47 deployed)
- Code: migration `20261115000000_gsc_sites.sql` (read-only `gsc_sites()`, platform admins only), Operations page card "Search Console access" with Confirm/Revoke (calls the existing `set_gsc_allowed`, unchanged; no button for a domain also registered in another agency); tests `test/portal-ops.test.mjs` (new case), `rls22.sql`.
- Checks: `npm test` 604/604; SQL suites through rls22.
- Deployment D47: PR #60 merged (371075e); deploy-seo-god run 43318779465 (run=true) succeeded. Search Console stays off until the owner sets `GOOGLE_KEY_JSON` and confirms the site (erudience.com: not confirmed yet, no other agency has the domain).

## 2026-11-12 (Phase 3 step 1: Search Console snapshot for the agents, D47; code change; D46 deployed)
- Code: `src/god/search-console.mjs` (`makeSearchSnapshotHandler`, `snapshotDue`, `searchForAgents`), `src/god/tick.mjs` (plans it daily), `src/god/agent-runner.mjs` (input field and rule), `cloud/worker/src/app.mjs` (handler with the Google key); test `test/search-snapshot.test.mjs` (new, 4 tests, mocked Google).
- Checks: `npm test` 603/603.
- Deployment D46: PR #59 merged (8f6a287); migration 20261114000000 applied to production (anon has no grant; as an agency member on real data: 4 specialists listed, reporter run $0.0747); portal built from main and published to seo.erudience.com (live md5 = build md5 `8b7233f0…`, previous kept as `previous-2026-11-12c.html`; Chromium: 38 agents bundled, no errors). A first upload went to a wrong `seo-portal/` folder (the upload URL already points at the site root); those two files and the folder were removed.
- Verification run (D45 live evidence): one low-risk `seo-snippet-optimizer` job queued on erudience.com (`verify-d45:2026-11-12`, budget $0.50), since specialists are planned once a week. The 22:15 UTC run: evidence lists `knowledge/titles-descriptions-and-ctr.md`, `search-intent-and-page-types.md`, `ai-search-visibility.md`, `content-quality-and-eeat.md` and `skills/answer-first-copy`; 7,440 in / 2,973 out tokens, $0.0892; second opinion by `seo-fact-checker`: pass, $0.0441; review rows quality-gate@1 pass and seo-fact-checker pass; completed; total $0.1333; scheduler run without errors. The advice declined to rewrite titles without Search Console data, as its playbook says, and listed the data it needs.

## 2026-11-12 (Phase 2: agent pages, D46; code change)
- Code: migration `cloud/portal/supabase/migrations/20261114000000_agent_pages.sql` (new, read-only functions), `cloud/portal/build.mjs` (`agentCatalog()`), `cloud/portal/app/index.html` (team page links and table, agent page); tests `test/portal-agent.test.mjs` (new), `cloud/portal/supabase/test/rls21.sql` (new).
- Checks: `npm test` 599/599; `bash cloud/portal/supabase/test/run.sh` all suites through rls21.
- Deployment (D45, earlier today): PR #58 merged as 167fa60; deploy-seo-god run 8 (run=true) succeeded; god_runs 90 (21:30 UTC) after the deploy: no errors, not paused.

## 2026-11-12 (Phase 1: playbooks, review of every AI output, second opinion, D45; code change)
- Code: `src/god/knowledge.mjs` (new), `src/god/agent-runner.mjs`, `src/god/worker.mjs`, `cloud/worker/build.mjs`, `cloud/worker/src/app.mjs`; tests in `test/agent-runner.test.mjs` (4 new or changed).
- Checks: `npm test` 597/597; `scripts/cf-local-e2e.mjs` and `scripts/god-pg-e2e.mjs` pass. Mocked API only until the live run.
- Docs: D45; STATUS rewritten (previous kept as `history/STATUS-to-2026-11-12.md`).
- Owner answers (2026-11-12): go on phases 0 and 1; build pruner/link builder but hold them; exams scored by the owner with outside help; budget stays $2/day.

## 2026-11-12 (System readiness plan; documentation only)
- Added `docs/product/SYSTEM-READINESS-PLAN.md`: phases 0 to 8 (sort out open items, trustworthy output, agent pages, real data, exams, sourced SEO/AEO/GEO knowledge, changes on the site, full multi-site readiness, ongoing), each with my work, owner actions and where, checks and costs. Proposal only; nothing built or deployed.
- STATUS.md section 7 points to it. No code, migration or deployment change.

## 2026-11-12 (First live specialist runs; evidence only)
- Owner approved the Erudience strategy at 19:39:59 UTC. Run 83 (19:45 UTC) adopted it, planned 4 specialists and ran 2 with the owner's Anthropic key: `seo-entity-reputation` ($0.0974) and `seo-reporter` ($0.0747), total $0.1721 of the $2/day budget, no errors. First real model calls of the agent runner (until now mocked only).
- Output check (read in the database): both stayed with supplied facts and named what they could not know (no Search Console, no entity data) instead of guessing; recommendations: Organization markup from confirmed facts only, logo, contact consistency, www redirect, Search Console and conversion tracking.
- `seo-content-pruner` and `seo-link-builder` are high risk (removals, outreach): waiting for agency approval before they start, as designed (D17).

## 2026-11-12 (Business brief at onboarding, $2/day budget, D44; code change)
- Code: `BRIEF` in `src/god/onboarding.mjs`; migration `20261113000000_business_brief.sql` (`site_brief`, `save_brief`); portal brief page, add-website flow, SEO God summary card (`cloud/portal/app/index.html`, `cloud/portal/build.mjs`); `cloud/worker/wrangler.toml` budget "2".
- Tests: `cloud/portal/supabase/test/rls20.sql`, `test/portal-brief.test.mjs`; updated `portal-god`, `portal-activity`, `portal-app` for the new flow. `npm test` 594/594; SQL suites incl. rls20 pass.
- Deployment 2026-11-12 ~19:35 UTC: migration applied to production (`apply_migration business_brief`); PR #57 merged (fd7226c); deploy-seo-god run #7 (run=true) succeeded with the $2/day budget; Worker secret names checked (ANTHROPIC_API_KEY present, values never read); portal published, live md5 = build md5 (a44aab42…), previous kept as `previous-2026-11-12b.html`; Chromium loads it with no errors.

## 2026-11-12 (Answers carried into the approved strategy, D43; code change)
- Code: `withAnswers()` in `src/god/onboarding.mjs`, used by `advance()` in `src/god/tick.mjs`; portal hint on the strategy card. Test in `test/onboarding.test.mjs`.
- Checks: `npm test` 592/592; `node scripts/god-pg-e2e.mjs` and `node scripts/cf-local-e2e.mjs` pass.
- Deployment 2026-11-12 ~18:47 UTC: PR #56 merged into `main` (45b314b); deploy-seo-god run #6 (run=true) succeeded, so the Worker carries D43 before the owner's first approval.

## 2026-11-12 (Live activity, D42; code change and one production migration)
- Code: `cloud/portal/supabase/migrations/20261112000000_activity.sql` (`site_activity`), "Live activity" card on the SEO God page (`cloud/portal/app/index.html`), tests `cloud/portal/supabase/test/rls19.sql` and `test/portal-activity.test.mjs`.
- Checks: `npm test` 591/591; `bash cloud/portal/supabase/test/run.sh` all suites incl. rls19 (no cross-agency rows, no Worker error text, clients/anon refused, read changes nothing).
- Deployment: migration applied to production `ymwwwhdlyjnqbxxhtcew` with `apply_migration` (read-only function only). Verified as an Erudience member in a rolled-back transaction: 11 events, 2 workers, heartbeat 4 runs/hour, 0 errors; a random user and anon are refused.
- Portal published 2026-11-12 ~18:48 UTC to seo.erudience.com after the owner reconnected Hostinger: built from the merged code with the legacy anon key; live md5 = build md5 (01ca3cff…); Chromium loads the sign-in page with no errors. Previous version kept on the server as `previous-2026-11-12.html` (md5 78eb4066…).

## 2026-11-12 (Pilot fixes and health monitoring, D41; code changes)
- `src/god/onboarding.mjs`: an address alone no longer marks a site as a local business (test in `test/onboarding.test.mjs`).
- `cloud/portal/supabase/functions/notify/core.mjs`: missing SMTP is a note, not an error (test updated). Redeployed as notify v2.
- New `scripts/god-health.mjs`, `test/god-health.test.mjs`, `.github/workflows/god-health.yml` (hourly, one issue labelled `seo-god-health`).
- `.github/workflows/deploy-seo-god.yml`: a "run" input deploys the scheduler running; default stays paused.
- Checks: `npm test` 590/590.

## 2026-11-12 (Pilot first run; portal published; deployment actions only)
- Owner set `SEO_GOD_PAUSED=false` in the Cloudflare dashboard; run 8 (01:00 UTC) scanned erudience.com (39 pages, 14 low findings), saved 11 facts and 8 questions, and drafted the strategy (awaiting approval). No errors, $0.
- Portal published to seo.erudience.com through the Hostinger connector's file upload (TUS); the network allowlist gained `srv1401-files.hstgr.io` and `seo.erudience.com` with the owner's approval. Rollback: upload `previous-2026-11-05.html` as `index.html`.

## 2026-11-12 (Worker deployed; pilot switched on in the database; deployment actions only)
- **Deployment (owner):** deploy-seo-god run #4 deployed `seo-god` paused to the Erudience Cloudflare account. Runs #1–#3 failed with Cloudflare authentication error 10000 because the account id given to the owner was wrong (the session's own Cloudflare connection only sees a different account); the owner read the right id from the dashboard URL.
- **Deployment:** for the owner's "go": the 3 non-pilot sites set to `paused` (saved in `backup_20261108.pilot_site_status`), then `set_god_paused(false)`. The Worker variable `SEO_GOD_PAUSED` is still `true` until the owner changes it in the dashboard.

## 2026-11-08 (Production deployment of Release 1; deployment actions only)
- **Deployment:** the owner ran the Release 1 SQL in the Supabase SQL editor (the full 1,581-line paste was truncated on a phone, so a short loader fetched `cloud/portal/supabase/release-1-apply.sql` at commit 674a931 with the `http` extension, checked its md5, ran it in one transaction and removed the extension). Verified read-only: 18 migrations, 0 cron jobs, 2 Vault secrets, 1 platform admin, paused.
- **Deployment:** `notify` v1 and `scan` v3 Edge Functions deployed via the Supabase connector. scan v3 imports `src/hosted/scan.mjs` from GitHub at the pinned commit (resolved at deploy time). Checks: both answer 403 without the secret; one job-mode read-only scan of erudience.com returned 200 and stored a snapshot.
- **Merge:** PR #51 merged into `main` (`5b5f103`, merge commit) on the owner's authorization ("do whatever you needed approval"); CI was green on 674a931.
- Not done: Cloudflare Worker (needs repository secrets), SMTP settings, portal publish, unpause.

## 2026-11-08 (Email via Supabase SMTP, D40; production preparation; branch claude/release-1)
- **Owner (chat):** use Supabase SMTP for email; do whatever needed approval.
- **Code:**
  - Migration `20261108130000_email.sql`.
  - The `notify` Edge Function.
  - The Worker calls `notify`, and reads the scan secret from Vault.
  - The portal's daily summary switch.
  - `.github/workflows/deploy-seo-god.yml`: manual, refuses an un-paused deploy.
  - `cloud/portal/supabase/release-1-apply.sql`, built by `scripts/bundle-release-1.mjs`: all migrations in one transaction for the SQL editor.
- **Tests:**
  - `notify.test.mjs`, `rls18.sql`, cf-worker (+2), portal-notes.
  - `npm test` 586/586; 18 SQL suites; rollback exact after 15 migrations; workerd e2e 31 checks, now without a copied scan secret.
  - Bundle dry-run on a production-shaped local database: applies, then refuses a second run.
- **Production actions:**
  - Read-only checks.
  - Created the `backup_20261108` schema with copies of all 8 existing tables and 21 function definitions.
  - The migration attempts through the Supabase connector did not run: each asks the owner for confirmation, and the confirmation timed out. The production migration history is unchanged at 3.
- **Blocked:**
  - Cloudflare: the saved deploy token is not attached by the session proxy.
  - Supabase management token: rejected.
  - The owner declined the replacement forms. The Worker deploys through the GitHub workflow instead.

## 2026-11-08 (Build batch: verified execution, notifications, reports, team page, brand discovery; branch claude/release-1)
- **Owner direction (chat, 2026-11-08):** keep building without re-asking settled decisions. Production writes, merges and live jobs still need explicit approval.
- **Code (commits 242ef4e, 3d40129, 967eb00, f6bd85e, 5f9948a):**
  - D37 verified execution:
    - `src/god/github.mjs`;
    - the `implement` handler;
    - scheduler deploy, follow and verify;
    - Worker wiring;
    - migration `20261108110000_github_execution.sql`;
    - the portal's "Changes to the website" card.
  - D38:
    - migration `20261108120000_notifications_reports.sql`;
    - the portal's Notifications page and menu badge;
    - the monthly work report with print;
    - the team page by the spec's departments.
  - D39: brand discovery.
  - Portal reliability: confirmations appear after the fresh render, and notifications load in the background. This was the root cause of the load-dependent browser-test failures.
  - Security: repository names with `.` or `..` segments are refused (found by a new test).
- **Tests:**
  - New: `github-execution.test.mjs` (7), `portal-github.test.mjs` (2), `portal-notes.test.mjs` (2), `portal-team.test.mjs` (2), `rls16.sql`, `rls17.sql`.
  - Extended: `discover.test.mjs` (+2), `portal-app.test.mjs`.
  - Workerd e2e: 31 checks, including the full GitHub execution path.
  - `npm test` 580/580; 17 SQL suites; tenant sweep 1,250 outsider calls to 39 functions, none leaked; rollback exact after 14 migrations; `god-pg-e2e.mjs` passes.
  - All 8 portal browser test files pass three times in parallel.
- **Deployment:** none. No production writes.

## 2026-11-08 (D35 merged into the consolidated Release 1 PR; branch claude/release-1)
- **Owner decision:** D1 confirmed (commit 311c85d by the owner). One agency approval adopts the automatically drafted strategy; high-risk changes keep their own approvals.
- **Merge:** `claude/strategy-draft` (PR #50) merged into `claude/release-1` (#51) with a merge commit.
  - Conflicts were only in the test runner order, the preflight list and docs.
  - Migration order is now 080000 → 090000 (strategy draft) → 100000 (invite-only).
- **Checks:** see STATUS section 4 for the re-run on the merged head.
- **Deployment:** none.

## 2026-11-08 (Exhaustive tenant-isolation test, stale-PR audit; branch claude/release-1)
- **Tests:** `cloud/portal/supabase/test/rls15.sql` (Gate E).
  - It finds every public function that a signed-in user or anon may call, and calls it as an outsider agency and as anon, aimed at every one of agency A's ids, with several text values.
  - It fails when a result contains agency A's ids or addresses, or when any of agency A's rows change. Each call is rolled back. New functions are covered automatically.
  - Result: 956 outsider calls to 30 functions; 925 refused; none leaked or changed data.
  - Mutation check: a planted function leaking a site, and one renaming a site, were both reported (for Mallory and for anon), so the test can fail.
- **Docs:** `STALE-PR-AUDIT-2026-11-08.md` (S4).
  - #24 is still useful: the root `action.yml` is on `setup-node@v4`.
  - #31 conflicts with #51 (owner choice Q5).
  - #23 conflicts with `main`; its work-evidence job needs an owner decision.
  - Stack PRs are superseded by #51 once it merges.
  - Nothing was closed.
- **Checks:** 14 SQL suites pass. #51 merges cleanly into `main`.
- **Deployment:** none.

## 2026-11-08 (Consolidated Release 1 PR, production change manifest, invite-only sign-up, D36; branch claude/release-1)
- **Owner decisions** (commits 76510d3 and ce68c03 by the owner): Q1 one consolidated PR; Q2 production preparation and a paused deployment only after reviews, each production change presented for approval; Q3 erudience.com read-only pilot; Q8 invite-only sign-up.
- **PR:** [#51](https://github.com/bishal-paul-git/seo-autopilot/pull/51), a draft consolidating #33–#49 into `main`. Merge commits; every original PR linked. #50 (D35) is kept out until the owner confirms D1.
- **Production, read-only:** catalog fingerprints compared with the repo.
  - Production equals the two portal migrations, except for a comment in `invite_member`, a stricter `on_new_user` grant, and a production-only owner-claim trigger (`claim_erudience`).
  - D25 is not applied. The data is compatible with every new constraint.
  - No writes.
- **Code:**
  - Migration `20261108100000_invite_only.sql` (not applied).
  - Portal sign-up message.
  - The Worker's planning and job routes honour both pause switches.
  - `cloud/portal/supabase/rollback/release-1.sql` and `scripts/db-rollback-check.mjs`.
  - Preflight list gains 080000 and 100000.
- **Docs:** `docs/implementation/RELEASE-1-PRODUCTION-CHANGE-MANIFEST.md` (steps P1–P7 with verification, rollback and approval status; erudience.com pilot matrix); D36; Cloudflare README; REVIEW-QUESTIONS Q8 follow-up.
- **Tests:**
  - `rls14.sql` (new); `portal-invite-only.test.mjs` (new); `cf-worker.test.mjs` (paused routes).
  - `npm test` 565/565; 13 SQL suites pass; rollback check exact and re-apply clean; `god-pg-e2e.mjs` and `cf-local-e2e.mjs` pass.

## 2026-11-08 (One agency approval per strategy, D35; branch claude/strategy-draft)
- **Decision:** D35, from REVIEW-QUESTIONS D1 (Claude recommendation, ChatGPT agreed; owner confirmed later the same day).
- **Code:**
  - `src/god/planner.mjs`: the strategy draft is queued right after the scan, ungated.
  - `src/god/handlers.mjs`: the draft result carries `adopt: true`.
  - `src/god/worker.mjs`: results that need adopting go to the agency after review.
  - `src/god/tick.mjs`: "request changes" on ungated work redoes it.
  - `src/core/job-lifecycle.mjs`: the worker cannot authorize or reject anything waiting for the agency.
- **Migration (not applied):** `20261108090000_strategy_draft.sql` redefines `transition_job` with the same rule.
- **Tests:**
  - `rls13.sql` (new); `god.test.mjs`, `onboarding.test.mjs`, `tick.test.mjs` updated.
  - `scripts/god-pg-e2e.mjs` now applies the new migration and checks one adoption approval and a redraft after "request changes".
  - `scripts/cf-local-e2e.mjs` now applies migrations 070000–090000 and checks one adoption approval in workerd.
  - `npm test` 563/563; 13 SQL suites pass; `god-pg-e2e.mjs` passes; `cf-local-e2e.mjs` 24 checks pass.
- **Docs:** D35; Cloudflare README migration list; preflight list gains 080000.
- **Deployment:** none.

## 2026-11-08 (Security fixes, D34, and go-live preflight; branch claude/security-fixes)
- **Review:** an independent security review of the stack found three exploitable defects (D34). All are fixed, with regression tests.
- **Migration (not applied):** `20261108080000_security_fixes.sql`.
  - `sites.gsc_allowed`, `gsc_allowed` (service only) and `set_gsc_allowed` (platform admins only).
  - The confirmation is cleared when a site's address changes, and refused while the domain is in another agency.
  - `create_job` now limits staff jobs: $5 each, gated when they carry a budget, priority clamped to 1–5, and 100 a day per person.
- **Code:**
  - Run-time daily cap for every paid run.
  - Search Console job and scan function: confirmed sites only.
  - Discovery keeps http(s) addresses only.
  - Portal `safeHref`.
  - `scripts/god-preflight.mjs`: a read-only go-live check (migrations, pause switch, recent scheduler runs, platform admin, scan function and its secret, Worker and its token) that says what to do next for each failing check.
- **Tests:** `rls12.sql`; `test/security-fixes.test.mjs` (4); `test/god-preflight.test.mjs` (4).
  - `npm test` 563/563; 12 SQL suites pass.
  - workerd end-to-end run passes; scan function in Deno on a real site passes.

## 2026-11-08 (Search Console for hosted sites, D33; branch claude/search-console)
- **Code:**
  - `src/god/search-console.mjs`: a Google service-account token via Web Crypto (Node and Workers), and the `search_console` job (small per-page and site-total queries; verdict against the rest of the site).
  - Learning stores each recommendation's full address and counts traffic verdicts in lessons.
  - The scheduler queues the measurement only when due and only with `GOOGLE_KEY_JSON`.
  - The Worker registers the handler when the secret is set.
- **Tests:**
  - `test/search-console.test.mjs` (4 tests: a real RS256 signature checked with the public key; queries never download page × date data; domain property tried before address prefix; a "better" verdict; flat traffic not counted as a win; no access goes to a person; the scheduler queues only when due and with a key).
  - `npm test` 555/555; workerd end-to-end run passes.
- **Not verified live:** no Google key in this environment; mocked responses only.

## 2026-11-08 (Operations, D32, and the review file; branch claude/operations)
- **Code:**
  - Portal **Operations** page, every agency member: their websites with approvals waiting, client requests, stuck work, strategy state, spend, and last-planned time or last error.
  - Platform admins also get scheduler health (runs, errors, usage against Workers Free) and the pause switch, with a reason.
- **Migration (not applied):** `20261108070000_operations.sql` (`platform_admins`, `agency_overview`, `platform_health`, `set_platform_paused`).
- **Docs:** `docs/implementation/REVIEW-QUESTIONS.md`, a shared file of questions, decisions, suggestions and disagreements with reply slots for the owner and ChatGPT. It is linked from STATUS.
- **Tests:**
  - `rls11.sql`: agencies see only their sites; agency members and clients are refused platform functions; nobody can make themselves admin.
  - `test/portal-ops.test.mjs` (2 tests, Chromium).
  - `npm test` 551/551; 11 SQL suites pass.

## 2026-11-08 (R1-D1 learning, D31; branch claude/learning)
- **Code:**
  - `src/god/learning.mjs` (pure): experiments from accepted advice with a per-page baseline; re-checks only on pages crawled again; lessons per agent from outcomes and agency refusals; lessons applied to the plan (pause, lower priority).
  - The scheduler learns before planning.
  - Agents receive the site's lessons.
  - The compact audit keeps the crawled pages (engine and scan function).
  - Jobs carry `updatedAt`.
  - The SEO God page gets a "What it has learned" section.
- **Migration (not applied):** `20261108060000_learning.sql` (`god_console` adds lessons and experiments; agency members only).
- **Tests:**
  - `test/learning.test.mjs` (6 tests, including the full loop through the scheduler).
  - `rls10.sql`.
  - The console browser test covers lessons and escaped addresses.
  - The workerd end-to-end run confirms experiments are opened in the Worker and shown in the console: 26 checks.
  - `npm test` 549/549; 10 SQL suites pass.

## 2026-11-08 (R1-P2 client portal; branch claude/client-portal)
- **Code (portal):**
  - Agency page **Client requests**. It shows every request in full with who sent it, and offers accept (with a budget), ask a question or decline, each with a note the client sees. It also covers client access: create or assign a client, invite people, and see members and pending invites.
  - **Signed-in client accounts:** reports plus a **Requests** page to send requests and see the status and the agency's notes. Clients never see agency pages, and their session never calls agency functions.
  - Share links stay anonymous and reporting-only, with no Requests page. The tests found that the share-link route would have shown the form, and that is fixed.
- **Code (engine):**
  - Work created outside the planner (accepted requests) enters the lifecycle through the scheduler and always goes to agency approval first.
  - `client_request` jobs are assessed by the SEO strategist in advise mode, with the client's text passed only as data.
  - Approving advice-only results completes them instead of parking them for an apply step.
- **Migration (not applied):** `20261108050000_client_portal.sql`
  - `agency_inbox`;
  - `review_submission` now gives accepted work a budget (it was 0, so it could never run) and checks risk and budget;
  - `submission_for_job` (service only);
  - `god_due_sites` treats a fresh request as due.
- **Tests:**
  - `rls9.sql`.
  - `test/client-request.test.mjs` (2 tests).
  - `test/portal-requests.test.mjs` (4 tests, including a page-script compile check that runs without a browser).
  - The workerd end-to-end run now covers the full client request path: 24 checks.
  - `npm test` 543/543; 9 SQL suites pass.

## 2026-11-08 (R1-P2 agency console; branch claude/agency-console)
- **Code:** portal page **SEO God**, agency only and never shown to clients. It covers:
  - the strategy draft and its status;
  - work waiting for the agency, showing the stored proposal and whether it is "approve to start" or "approve this result";
  - approve, request changes or reject, with a note;
  - onboarding questions with answers;
  - escalated work with "Try again";
  - work in progress, recent results and spend.

  Model and site text are always escaped.
- **Migration (not applied):** `20261108040000_agency_console.sql` (`god_console`, `answer_question`, `retry_job`; members of the site's agency only; the lifecycle still applies).
- **Tests:**
  - `rls8.sql`: members only; agency B, clients and anonymous users refused; gated work cannot be requeued without approval; answers supersede with history; audited.
  - `test/portal-god.test.mjs`: 2 tests in Chromium covering decisions, questions, retries, a hostile proposal rendered as text, clients never seeing the page, phone width, and the message shown before the update is applied.
  - `npm test` 537/537; 8 SQL suites pass.
- **Not deployed:** the portal at seo.erudience.com is unchanged.

## 2026-11-08 (Cloudflare execution, D30; branch claude/cloudflare-execution)
- **Code:**
  - `cloud/worker/`: the Worker. A Cron run, per-site planning and per-job runs through the SELF binding, a remote scan, the internal token, fail-safe settings and a build that bundles the agent prompts and packs.
  - The scan function gets job mode, scans one site per request (fixes a CPU-limit risk), caps scans at 40 pages and stores the portal snapshot.
  - Agent runner: injectable prompts and base URL.
  - The strategy step reuses the scan kept in memory.
  - The crawler is imported lazily.
  - Module-level file reads in `core/agents.mjs`, `audit/engines.mjs` and `analysis/verticals.mjs` no longer crash a bundled Worker. Found by running in workerd.
- **Migration (not applied):** `20261108030000_cloudflare_execution.sql` (pause switch, due-site rotation, lease reaper, run log, usage).
- **Tools:** `scripts/cf-measure.mjs` (CPU per step on real sites), `cf-runtime-audit.mjs` (generated runtime matrix), `cf-local-e2e.mjs` (Worker in workerd against the real migrations), `scan-fn-local.mjs` (scan function in Deno).
- **Tests:**
  - `npm test` 535/535.
  - 7 SQL suites, including the new `rls7.sql`.
  - `god-pg-e2e.mjs` passes.
  - `cf-local-e2e.mjs` in workerd: 18 checks pass.
  - `scan-fn-local.mjs` in Deno on a real site: 8 checks pass.
- **Docs:** `docs/cloudflare/` (setup, rollback, runtime matrix, usage estimate, measurements); D30; PR #42's plan merged in.
- **Live:**
  - Read-only Supabase check: still 3 migrations, `scan` v2, no jobs tables.
  - The Cloudflare account could not be read from this session (no credential applied to the API).
  - **No deployment and no production change.**

## 2026-11-08 (R1-A2 agent runner, D29; branch claude/r1-agent-runner)
- **Code:** `src/god/agent-runner.mjs` (advise-only agent runs on the user's key, budget-bounded, cost from API usage, refusal fallback); worker escalation outcome, cumulative per-job budget, retry cap on review-driven retries; `scripts/god-run.mjs` enables agents when a key is set.
- **Tests:** `test/agent-runner.test.mjs` 7/7 (mocked API); `npm test` 526/526; six SQL suites and `god-pg-e2e.mjs` pass.
- **Not done:** no live model call (no key in this environment). No production change.

## 2026-11-08 (R1-A2 scheduler, D28; branch claude/r1-scheduler)
- **Code:** `src/god/tick.mjs` (advance agency decisions, plan per site, budget reservation, bounded run); `scripts/god-run.mjs` (Supabase or in-memory dry run); worker stores outputs and costs, review fails overspending; stores gain `listJobs`, `recordOutput`, `spendSince`, `listSites`; scan handler keeps a compact audit and profile in memory.
- **Migration (not applied):** `20261108020000_r1_scheduler.sql` (job_costs, record_job_output, site_spend, site_jobs, god_sites; memory kinds report and setting).
- **Tests:** `test/tick.test.mjs` 6/6; `npm test` 519/519; `rls6.sql` added to `run.sh` (six suites pass); `god-pg-e2e.mjs` extended with two scheduler ticks (passes).
- **Live evidence:** in-memory dry run on erudience.com and manchesterdisrepairclaims.co.uk (29.6 s for both scans; strategy accepted after two simulated agency approvals; 7 planned agent jobs deferred: no runner). No production change.

## 2026-11-08 (R1-B1 onboarding; branch claude/r1-onboarding)
- **Code:** `src/god/onboarding.mjs`, `src/god/handlers.mjs`, store memory methods; migration `20261108010000_r1_memory.sql` (not applied).
- **Tests:** `test/onboarding.test.mjs` 3/3; `rls5.sql` (memory: supersede, history, per-site privacy, client and other agency refused); five SQL suites pass.
- **Live evidence:** onboarding through the worker on erudience.com (16 s) and manchesterdisrepairclaims.co.uk (10 s); one bug found and fixed (multi-value facts).

## 2026-11-08 (R1-A2 orchestration; branch claude/r1-orchestration)
- **Code:** `src/god/` (departments, per-site planner, independent reviewer, memory and Supabase stores, worker); `scripts/god-pg-e2e.mjs`.
- **Tests:** `test/god.test.mjs` 8/8; `god-pg-e2e.mjs` passes against the four migrations on Postgres 16. Not deployed; no live handlers.
- **Docs:** `docs/product/R1-ORCHESTRATION.md`.
- **Fix:** the registry counted a job as tested whenever its name appeared as a string in any test; it now requires `runJob("name")` or an import of the job module. Untested jobs: 10 (was reported as 5).

## 2026-11-08 (R1 audit and contracts; branches claude/r1-audit-plan, claude/r1-contracts)
- **Docs:** `docs/product/R1-AUDIT-AND-PLAN.md` (gap and traceability matrix against PR #35, PR integration plan, milestones, readiness scorecard); `docs/product/R1-CONTRACTS.md`; D27.
- **Code (not applied anywhere):** migration `20261108000000_r1_contracts.sql`; `src/core/job-lifecycle.mjs`.
- **Tests:** `cloud/portal/supabase/test/rls4.sql` (+ `shim4.sql`), run by `run.sh`: client isolation, client projection, untrusted submissions, crafted calls refused, agency-only approval, review independence, retry cap, idempotency, anonymous refused, existing renames still work. `test/job-lifecycle.test.mjs` (JS and SQL tables identical). All four SQL suites pass on Postgres 16.
- **Live:** read-only checks of Supabase only. No production change.

## 2026-11-07 (audit and hardening, D26; branch claude/audit-refinement)
- **Code:** `src/hosted/safe-fetch.mjs` (SSRF guard), robots.txt in hosted crawls (`src/audit/crawl.mjs`, `src/hosted/scan.mjs`), `host-variant-canonical-only` rule, `scripts/build-registry.mjs`.
- **Migration (not applied):** D25 hardened: host-only lower-casing, `sites_url_public` constraint, 20 adds per org per day.
- **Tests:** `test/safe-fetch.test.mjs`, `test/registry.test.mjs`, `cloud/portal/supabase/test/shim3.sql`, `rls3.sql`, `run.sh`. `npm test` 498/498; SQL suites pass.
- **Docs:** `AGENTS.md`, `docs/system-architecture.md`, `docs/registry.md`/`.json`, `docs/security.md`, `docs/deployment-status.md`, `docs/test-matrix.md`, `docs/runbook.md`, `docs/release-checklist.md`; DEPARTMENTS.md status corrected.
- **Live evidence:** real hosted scans of the three owner sites (network allowlist for them added to the session environment with the owner's approval). Production state read only; **no production change** in this session.

## 2026-11-05 (code: plan completion without new scope)
- **Code:** 12 audit rules from the existing gap list (`src/audit/rules.mjs`, `extract.mjs`, `crawl.mjs`: host variants, TLS expiry, broken images; recipes in `knowledge/audit-fix-recipes.md`); URL inspection four at a time (`src/jobs/daily.mjs`); address-only scans add Search Console rows and priorities (`src/hosted/scan.mjs`), and the `scan` function signs a Google token with Web Crypto from the optional `GOOGLE_KEY_JSON` secret; portal shows the Search Console step.
- **Checks:** `npm test` 490/490 (new `test/audit-more.test.mjs`, 8 tests; Search Console fallback test). Web Crypto JWT signature verified against Node's verifier with a generated key. Not run: a real Google token, a real scan (the D25 migration is still not applied).
- **Not done, needs keys or access:** AEO extras (query fan-out, local citations), WordPress changes, real-key provider tests. Measured and dropped: npm caching (install takes 2-3 s of the 8-minute daily run).

## 2026-11-04 (code: websites connected by address; config: fewer Actions minutes)
- **Code:** `src/analysis/discover.mjs` (business details a site states, with sources), `src/hosted/scan.mjs` (snapshot from an address alone), `cloud/portal/supabase/functions/scan/index.ts` (Edge Function: claim, scan, store), `cloud/portal/build-scan.mjs` (copies the modules in), migration `20261104000000_portal_url_sites.sql`, portal "Add and scan", scanning state, "Scan now", "About this website". Decision D25.
- **Config:** seo-backlinks template weekly; the same change merged in erudience-flow-engine#118, tenanthousingdisrepair#41 and excel-error-finder#15. Token-diet PRs merged in all 7 repos.
- **Checks:** `npm test` 481/481.
- **Deployment (2026-11-05):** `scan` Edge Function v1 deployed (verify_jwt off; POST without the secret returns 403, GET 405). Portal page built with the anon key and pushed to erudience-flow-engine `seo-portal` `660aadb`; Hostinger build `01a1a90b` completed 00:11 UTC. Migration not applied: `apply_migration` waited twice for a confirmation that was not answered, and the Management API returned "Invalid access token"; the owner runs it in the SQL Editor.

## 2026-11-03 (config and docs only: smaller session context)
- **Config, no code change:** `.claude/settings.json` (new) denies MCP connectors this repo never uses: duplicate GitHub connectors, unrelated Supabase projects (matched by project URL), Whop, Gumroad, Stripe, Shopify, Lovable, ElevenLabs, Twilio, n8n, Vercel, Render and personal apps. Same kind of file added to keel, excel-error-finder, erudience-flow-engine, feed-to-site-magic, marketingmouse and tenanthousingdisrepair (each with its own list).
- **Docs:** `STATUS.md` cut from 30 KB to about 4 KB; the full previous version is `history/STATUS-to-2026-11-03.md`.
- **Checks:** settings files parse as JSON. Not yet checked: that denied tools leave the context (`/context` next session).

## 2026-10-31 (deployment: portal live on Supabase seo-autopilot)
- **Deployment only, no code change:**
  - Remaining portal SQL run by the owner; seed applied (org, 3 sites, 2 client links, owner-claim trigger).
  - 2 snapshots pushed through the live `ingest` function.
  - Page built with the anon key and deployed to seo.erudience.com (erudience-flow-engine `seo-portal` `69f0d00`, Hostinger build `01a1908c`).
- **Checks (live, curl):**
  - ingest 401 on a malformed token, and "unknown token" on an unknown one;
  - `shared_site(mdc)` returns data for anon;
  - anon cannot read `sites` (42501).
- **Not done:** browser check of the live page (proxy blocks it); snapshot dates not backdated to 24 Oct (confirmation unanswered).

## 2026-10-30 (v2.22.0 prepared: portal approvals, team, brand, growth)
- **Code:**
  - **New migration:** `cloud/portal/supabase/migrations/20261030120000_portal_approvals_team_brand.sql`, with the `decisions` and `invites` tables, brand columns and the growth functions.
  - **Ingest function:** now also returns pending decisions.
  - **`src/lib/gh.mjs`:** `openIssues`, `applyAction`.
  - **`src/analysis/portal.mjs`:** `issueRows`, `decisionActions`.
  - **`src/jobs/portal.mjs`:** lists the issues and applies decisions.
  - **Portal page:** Approvals, Team and brand, growth card, client brand.
  - **Templates:** `seo-implement` (dispatch) and `seo-daily` (`actions: write`, GitHub env on the portal step).
- **Tests:** `test/portal.test.mjs` (8 tests), `test/portal-app.test.mjs` (extended) and `cloud/portal/supabase/test/rls2.sql`.
- **Docs:**
  - agent count corrected to 38 and playbooks to 30 (`CLAUDE.md`, `docs/agents.md`, `docs/strategy.md`, `docs/connected-projects.md`);
  - D24.
- **Checks:** `npm test` 473/473; both access files pass on local Postgres 16.15 with the stand-in.
- **Deployment:** none; Supabase `seo-hridoy` is still INACTIVE.

## 2026-10-30 (client portal: v2.21.0 prepared)
- **Code (branch `claude/hopeful-euler-662mu5`):**
  - **New:**
    - `src/analysis/portal.mjs`, `src/jobs/portal.mjs` (registered);
    - `traffic()` in `src/lib/ga4.mjs`;
    - `cloud/portal/` (`app/index.html`, `build.mjs`, `supabase/migrations/20261030000000_portal.sql`, `supabase/functions/ingest/index.ts`, `supabase/test/{shim,rls}.sql`, README);
    - `test/portal.test.mjs` (6 tests) and `test/portal-app.test.mjs` (1 browser test).
  - **Changed:** `seo-daily` template (portal step), `doctor` keys, config schema (`portal`), `docs/jobs.md`, `.gitignore`, version 2.21.0.
- **Docs:** DECISIONS D23.
- **Checks:**
  - `npm test` 471/471;
  - access rules on local Postgres 16.15 with the shim: all checks passed;
  - snapshot parity with the 24 Oct dashboard data for the two sites (differences only in tie order and a leading slash on keyword pages).
- **Deployment:** none.
  - Supabase `seo-hridoy` is INACTIVE (paused): `execute_sql` reports "Database is possibly not accessible", and `deploy_edge_function` reports "status 'INACTIVE'".
  - The Supabase management API token in this session is rejected (401).
  - The Hostinger connector needs re-authorisation.

## 2026-10-23 (packs step 4: listings job; product name proposal)
- **Deployment (merge):** https://github.com/bishal-paul-git/seo-autopilot/pull/21 (YouTube) merged as `c70b7aa` after CI passed.
- **Code (branch `claude/hopeful-euler-662mu5`):**
  - new: `src/lib/google-business.mjs` (Business Profile Information API v1 and reviews v4; Merchant API products v1), `src/analysis/listings.mjs`, `src/jobs/listings.mjs` (registered; MCP allowlist), `test/listings.test.mjs` (7 tests);
  - changed: router (four new routes), `team` reads `listings.json`, weekly template step, `doctor` keys, three pack agents' Inputs, `nameKey` exported from `src/analysis/local.mjs`, `docs/jobs.md`, brief 12 status.
- **Docs:** DECISIONS D22, the product-name proposal.
- **Checks:** `npm test` 463/463. Not run against live Business Profile or Merchant Center accounts.

## 2026-10-23 (v2.19.0 released; brief 14 step 4: YouTube)
- **Deployment (release):** https://github.com/bishal-paul-git/seo-autopilot/pull/20 merged as `e3f700a`. The tag-release workflow tagged `v2.19.0` and moved `v2` and `v2-stable` to `e3f700a` (checked with `git ls-remote`). The GitHub Release was published by github-actions at 02:06 UTC. npm skipped (no `NPM_TOKEN`).
- **Code (branch `claude/hopeful-euler-662mu5`):**
  - new: `src/lib/youtube.mjs`, `test/youtube.test.mjs` (5 tests);
  - changed: `src/analysis/keywords.mjs` (`videoCandidates`, `videoSummary`, `videoMarkdown`), `src/jobs/keywords.mjs`, config and schema (`research.youtubeChannel`), `doctor`, weekly keywords env (`YOUTUBE_API_KEY`, `STACKEXCHANGE_KEY`), `docs/research-suite.md`, brief 14 status.
- **Checks:** `npm test` 455/455. Not run against the live YouTube API.

## 2026-10-23 (brief 14 step 3: open data; v2.19.0 prepared)
- **Deployment (merge):** https://github.com/bishal-paul-git/seo-autopilot/pull/19 (Keyword Planner) merged as `d3215ce` after CI passed on Node 20 and 22.
- **Code (branch `claude/hopeful-euler-662mu5`):**
  - new: `src/lib/open-data.mjs` (Wikipedia search and pageviews, Stack Exchange search), `test/open-data.test.mjs` (6 tests);
  - changed: `src/analysis/keywords.mjs` (`interest`, `communityQuestions`, `openDataMarkdown`), `src/jobs/keywords.mjs`, config validation and schema (`research.stackExchangeSites`), `docs/research-suite.md`, brief 14 status;
  - version 2.19.0 in `package.json`, `plugin.json` and the root CHANGELOG.
- **Checks:** see STATUS. Nothing run against the live Wikipedia or Stack Exchange APIs from this sandbox.

## 2026-10-23 (brief 14 step 2: Keyword Planner)
- **Code (branch `claude/hopeful-euler-662mu5`):**
  - new: `src/lib/google-ads.mjs` (Google Ads API `generateKeywordIdeas`, v24 by default; OAuth refresh-token or service-account sign-in), `test/google-ads.test.mjs` (6 tests);
  - changed: `src/analysis/keywords.mjs` (a `planner` source; Google's volume ranks first in `demand`), `src/jobs/keywords.mjs`, `doctor` optional keys, the weekly keywords step env, `docs/research-suite.md`, `docs/jobs.md`, brief 14 status.
- **Checks:** `npm test` 444/444. **Not run against a live Google Ads account:** the owner has no developer token yet.

## 2026-10-23 (brief 14 step 1: gsc job)
- **Research (docs):**
  - the GitHub topic `seo-free` (5 small tools; nothing to reuse);
  - Wizible (a competitor built on Search Console; third-party listings only, the site did not resolve from the sandbox);
  - Google Ads Keyword Planner access rules.

  Logged as `docs/roadmap/14-free-data-sources.md`.
- **Code (branch `claude/hopeful-euler-662mu5`):**
  - new: `src/analysis/gsc.mjs`, `src/jobs/gsc.mjs` (registered; MCP allowlist), `test/gsc.test.mjs` (6 tests);
  - changed: router (sitemap findings → seo-indexing-monitor; Discover and News drops → seo-strategist), `team` reads `gsc.json`, the weekly template gets a `gsc` step, the seo-indexing-monitor's Inputs, `docs/jobs.md`.
- **Checks:** `npm test` 438/438. **Not run against a live Search Console property.**

## 2026-10-23 (v2.18.0 released)
- **Deployment (release):**
  - Merged https://github.com/bishal-paul-git/seo-autopilot/pull/17 (`b601534`).
  - The tag-release workflow tagged `v2.18.0` and moved `v2` and `v2-stable` to `b601534` (checked with `git ls-remote`). The release was published by github-actions at 01:26 UTC.
  - npm was skipped: no `NPM_TOKEN`.

## 2026-10-23 (PR #16 merged; packs step 3: shop job; v2.18.0 prepared)
- **Integration:** PR https://github.com/bishal-paul-git/seo-autopilot/pull/16 merged (`a47c055`).
- **Code (branch `claude/hopeful-euler-662mu5`):**
  - new: `src/analysis/shop.mjs`, `src/jobs/shop.mjs` (registered; MCP allowlist), `test/shop.test.mjs` (6 tests);
  - changed: router (`shop.json` → seo-ecommerce, low-only findings not routed), `team` reads `shop.json`, the weekly template gets a `shop` step;
  - the seo-ecommerce agent's Inputs name `shop.json`; `docs/jobs.md` updated;
  - version 2.18.0 (CHANGELOG, `package.json`, `plugin.json`).
- **Known limit, documented in code:** the price check accepts any price shown on the page, so a stale markup price equal to a shown "was" price is not caught.
- **Checks:** `npm test` 431/431. The local and shop jobs have run only against fake sites.

## 2026-10-23 (PR #15 merged; vertical packs step 2: local job)
- **Integration:** PR https://github.com/bishal-paul-git/seo-autopilot/pull/15 merged (`48bfeb7`).
- **Code (branch `claude/hopeful-euler-662mu5`):**
  - new: `src/analysis/local.mjs`, `src/jobs/local.mjs` (registered; MCP allowlist), `test/local.test.mjs` (8 tests);
  - changed: router (`local.json` → citation auditor, local content writer), `team` passes `local.json`, the weekly template gets a `local` step;
  - config: new optional `business` setting, with schema;
  - three local agents' Inputs now name `local.json`; docs updated.
- **Bug caught by tests before commit:** stripping a country code with a regex ate digits (`+44 20…` lost the 2). Phones are now compared by their last 9 digits.
- **Checks:** `npm test` 424/424. The job has run only against a fake site; **no real local business site has been checked yet**.

## 2026-10-23 (v2.17.0 released; vertical packs step 1)
- **Deployment (release):**
  - Merged https://github.com/bishal-paul-git/seo-autopilot/pull/14 (`ae26980`).
  - The tag-release workflow tagged `v2.17.0` and moved `v2` and `v2-stable` to `ae26980` (checked with `git ls-remote`).
  - The GitHub Release v2.17.0 was published by github-actions at 01:08 UTC.
  - The npm publish step was skipped: there is no `NPM_TOKEN` secret yet.
- **Code (branch `claude/hopeful-euler-662mu5`):**
  - vertical packs step 1: `departments/verticals/packs.json`, `src/analysis/verticals.mjs`, router, install filter (`init`, `upgrade`), `doctor`, the `verticals` config setting and schema;
  - `test/verticals.test.mjs` (6 tests);
  - docs: configuration, the verticals charter, brief 12 status, DECISIONS D21, CHANGELOG Unreleased.
- **Checks:** `npm test` 415/415.

## 2026-10-23 (Stage A: open-source launch readiness, v2.17.0 prepared)
- **Code and CI:**
  - `action.yml` (one-line GitHub Action);
  - npm publish step in `tag-release.yml` (only with an `NPM_TOKEN` secret; the token reaches only that step);
  - `package.json` files trimmed (no `__pycache__`, `docs/implementation`, `docs/research`, `docs/roadmap` or `docs/launch`; `NOTICE` added);
  - `scripts/build-site.mjs`: computed counts and Start, FAQ, Compare and Roadmap pages;
  - 2 new tests in `test/agents.test.mjs`: plugin version and landing-page counts, and the Action's input safety.
- **Docs and community:**
  - `docs/compare.md`, an updated `docs/faq.md`, and a rewritten README front door;
  - `NOTICE`, `TRADEMARK.md`, DCO in `CONTRIBUTING.md`, and the waitlist issue form;
  - `docs/launch/` (checklist, post drafts, case-study template);
  - plugin and marketplace metadata.
- **Checks:**
  - `npm test` 409/409; Python tests OK; all workflow, action and issue-form YAML parses.
  - Fresh install: `npm pack`, then the tarball installed into new Next.js, Hugo and plain-HTML repositories. `init` created 12 workflows, 38 agents, 7 skills and 29 playbooks in each, and detected Next.js in edit mode. `doctor` ran; its only failure was the unreachable sitemap (example.org; no network from the sandbox).
  - The Action script was exercised locally: an invalid job name was refused.
- **Mistake caught:** a local Action test ran `init` inside the product repository, because `init` has no `--cwd` flag. The stray files were untracked and removed before commit, and `.gitignore` was restored.
- **Not done (owner):** npm token, Marketplace listing, Discussions and labels, demo video, live provider keys, connector deployment.

## 2026-10-22 (PR #13 merged)
- **Integration:**
  - Merged https://github.com/bishal-paul-git/seo-autopilot/pull/13 (`3b8881a`): the hosted connector, and the KV binding for Cloudflare account 8566.
  - The PR also fixes `main`. `54595d8` (local SEO agents, pushed straight to `main`) had broken 4 agent tests. The fix sets the count to 38, lists the new agents in the plugin, adds the site-profile line to 4 agents, and adds 2 playbooks to the index. It also removes two unsourced percentages.
- **Checks:** `npm test` 407/407 locally; CI green on Node 20 and 22.
- **Deployment:** none. The connector is still to be deployed by the owner; steps are in STATUS.

## 2026-10-22 (Erudience upgrade; hosted connector started)
- **Erudience (site repository, deployment action):**
  - Opened, then squash-merged at the owner's request, https://github.com/bishal-paul-git/erudience-flow-engine/pull/91 (`ce934ba`): the seo-autopilot 2.16 upgrade.
  - Workflows were taken from the templates, and the site's ingest URL, IndexNow key name, report folder and implementer rules were put back. `seo-implement` gained `workflow_call`, which the new `seo-autopilot` workflow needs.
  - Checks: the YAML parses, `doctor` loads the config (92 pages), and the Hostinger preview built. PR checks were skipped because they run only on `seo/*` branches.
  - No scheduled run with 2.16 has been observed yet.
- **Code (branch `claude/hopeful-euler-662mu5`, not merged):**
  - `src/mcp/core.mjs` (new): protocol and read tools over a store. `src/mcp/server.mjs` now uses it, with a file store; the exported API is unchanged. Also fixed the "ready" log line, which was unreachable.
  - `cloud/connector/` (new): `src/worker.mjs` (OAuth 2.1 and `/mcp`), `src/github.mjs` (state-branch store), `src/crypto.mjs`, `wrangler.toml`, `README.md`.
  - `test/connector.test.mjs` (new, 5 tests).
- **Docs:** `docs/mcp.md` (hosted section), DECISIONS D20, root `CHANGELOG.md` Unreleased.
- **Checks:**
  - `npm test` 402/402.
  - `npx wrangler@4.45.0 deploy --dry-run`: bundled, 30.25 KiB.
  - `wrangler dev`, then curl: the discovery endpoints answered; `/mcp` returned 401 with `WWW-Authenticate`; registration returned 201; the consent page set its cookie; a POST without the cookie got 400; a POST with it got 302 to GitHub; a made-up code got `invalid_grant`.
  - **Not run:** real GitHub sign-in, real Claude or ChatGPT clients, any deployment.

## 2026-10-22 (release v2.16.0)
- **Code/CI:** added `.github/workflows/tag-release.yml` (`de4c8e8`): a manual workflow that checks the version against `package.json`, runs `npm test`, tags `main`, moves `v2` (and `v2-stable` if ticked) and creates the GitHub Release from `CHANGELOG.md`. Added because tag pushes from this session are refused (403).
- **Integration:** merged PR #12 (`1d94490`) and Dependabot #6 and #7; committed v2.16.0 (`ffb993b`).
- **Deployment (release):** tag-release run 39817957254 succeeded. `v2.16.0`, `v2` and `v2-stable` point at `de4c8e8` (`git ls-remote`). GitHub Release v2.16.0 published by github-actions. No site upgraded or run yet.
- **Checks:** `npm test` 397/397 locally and inside the workflow run.

## 2026-10-22 (pushed; draft PR #12)
- **Integration only:**
  - GitHub write access was restored.
  - Merged the old remote branch: its two docs commits were already in `main` via #9, so I kept this branch's version of STATUS and CHANGELOG.
  - Merged `origin/main` (v2.15.0, #11); the only conflicts were in the two changelogs, and I kept both sides.
  - Pushed, and opened draft PR https://github.com/bishal-paul-git/seo-autopilot/pull/12.
- **Checks:** `npm test` 397/397; Python tests OK; workflow YAML parses.
- **Deployment:** none (nothing released).

## 2026-10-22 (refinements)
- **Code:** `doctor` now reports the optional research keys and the autopilot, live-rank and AI-visibility switches.
- **Docs:**
  - `README.md` gains rows for the research suite, site intelligence, autopilot and MCP.
  - Its "one rule" section is rewritten for D17, and the honest limits now say provider integrations are mock-tested only.
  - `site/` regenerated (agents page lists 33 agents).
- **Checks:** `npm test` 388/388; `doctor` run in a fresh `init` project; `node scripts/build-site.mjs` ran clean.
- **Not pushed** (GitHub writes still refused).

## 2026-10-20 (D19 site intelligence and MCP server)
- **Code:**
  - `src/mcp/server.mjs` and the `mcp` CLI command; `mcpServers` in `.claude-plugin/plugin.json`.
  - Analysis modules: `src/analysis/linkgraph.mjs`, `vitals.mjs`, `changes.mjs`, `schema.mjs`, `entity.mjs`.
  - Jobs: `linkgraph`, `vitals`, `changes`, `schema`, `entity`.
  - Intent labels on rank rows.
  - Router rules and team inputs; `research.logo` and `research.sameAs` config; workflow steps.
- **Docs:** `docs/mcp.md`, the site intelligence section in `docs/research-suite.md`, `docs/jobs.md` rows, D19, and inputs for 6 agents.
- **Checks:**
  - `npm test`: 388 pass, including a real stdio MCP session.
  - All workflow YAML parses.
  - The Chrome UX Report, Knowledge Graph and Wikidata APIs are mocked; **no live call** was made.
- **Not pushed** (GitHub writes refused).

## 2026-10-20 (D18 research suite)
- **Code:**
  - `src/analysis/text.mjs`, `keywords.mjs`, `rank.mjs`, `gap.mjs`, `optimize.mjs`, `ai-visibility.mjs` and `authority.mjs`.
  - `src/lib/research-sources.mjs` (Bing, DataForSEO, Open PageRank, autocomplete) and `src/lib/ai-engines.mjs` (Perplexity, OpenAI, Anthropic, Gemini).
  - Search features added to `src/lib/serp.mjs`, and paging (`extra`) to the Search Console helper.
  - Jobs: `keywords`, `rank`, `gap`, `optimize`, `ai-visibility`, `authority` and `forecast`.
  - Python `engines/python/seo_engine/forecast.py` and a `forecast` CLI command.
  - Router rules and the `team` inputs; the forecast line in the monthly report.
  - Config `research` validation and schema; `templates/data/tracked-queries.json`.
  - Workflow steps in `seo-daily`, `seo-weekly` and `seo-monthly`.
- **Bug found by a test and fixed:** re-fetched Search Console days were added to the saved history instead of replacing it (`mergeSeries`).
- **Docs:** `docs/research-suite.md`, rows in `docs/jobs.md`, D18 in `DECISIONS.md`, inputs for 13 agents.
- **Checks:**
  - `npm test`: 364 pass.
  - `python3 -m unittest discover -s tests` (engines/python): 27 pass.
  - The forecast CLI was run end to end on synthetic data.
  - All workflow YAML parses.
  - Every provider is mocked. **No live provider call was made.**

## 2026-10-20 (agents and skills from the owner's research notes)
- **Content (product):** 3 agents (`departments/research/agents/seo-serp-analyst.md`, `seo-topic-mapper.md`, `departments/ai-search/agents/seo-ai-visibility-tracker.md`) and 5 skills (`departments/skills/question-mining`, `search-intent-labelling`, `traffic-potential`, `broken-link-reclamation`, `ai-answer-testing`); skill references added to 6 existing agents; charters, org chart, `.claude-plugin/plugin.json`, `docs/agents.md`, `CLAUDE.md` counts.
- **Source:** the owner's three research notes (Ahrefs vs Semrush; two architecture blueprints). The GitHub repositories they name could not be opened from this session (403), so no code or licence was checked and nothing was copied.
- **Checks:** `npm test` 326/326 (agent structure, skill two-way references, plugin list). Agents not evaluated on real outputs.

## 2026-10-20 (D17 parts 3 to 5: watch and undo, monthly report, work orders drive agents)
- **Code:**
  - Watch and undo: `src/analysis/watch.mjs`, `src/jobs/watch.mjs`, `templates/workflows/seo-watch.yml`; automerge labels `undo`-level merges `seo-watch`.
  - Monthly: `src/analysis/monthly.mjs`, `src/jobs/monthly.mjs`, `templates/workflows/seo-monthly.yml`.
  - Work orders: `workOrderIssues()` and `AUTOPILOT_AGENTS` in `src/analysis/work-orders.mjs`; `team` opens the issues when `SEO_AUTOPILOT=true`; `seo-weekly` passes the switch; `seo-implement` accepts `seo-work-order` and reads `agent:<name>` (three content agents only), with snippet and link rules.
  - Tests: `test/watch.test.mjs` (5), `test/monthly.test.mjs` (5), one new work-order test, three new workflow assertions.
- **Docs:** root `CHANGELOG.md`, `docs/jobs.md` (watch, monthly, team), D17 roadmap in `DECISIONS.md`, this file, `STATUS.md`.
- **Checks:** `npm test` 323/323; every workflow template parses as YAML; `bash -n` on every run script; `init` into an empty repository installs all 12 workflows with placeholders filled.
- **Not run on GitHub.** Not pushed (GitHub writes refused). No deployment.

## 2026-10-20 (D17: graduated autopilot, part 2: the autopilot loop)
- **Code:**
  - `pickWork()` in `src/analysis/autonomy.mjs`, and `run autopilot --pick`.
  - New `templates/workflows/seo-autopilot.yml`.
  - `workflow_call` inputs added to `seo-implement` (issue), `seo-check` (ref, base), `seo-review` (pr) and `seo-automerge` (branch).
  - Automerge finds the head commit itself when called, and matches check runs named either "build" or "<job> / build".
  - Tests: 2 new autonomy tests; a workflow test that the called build check never receives secrets; local reusable workflows allowed in the pinning rule.
- **Checks:** `npm test` 303/303; YAML parse; `bash -n`; `init` installs the workflow with placeholders filled.
- **Not run on GitHub.** Not pushed (GitHub writes refused).

## 2026-10-20 (D17: graduated autopilot, part 1)
- **Owner decision:** routine changes publish without a person after automated checks. Recorded as D17; `CLAUDE.md` rule #1 rewritten.
- **Code:**
  - New `src/analysis/autonomy.mjs` and `src/jobs/autopilot.mjs` (registered as `autopilot`).
  - Config validation and schema for `site.autopilot`.
  - `templates/workflows/seo-automerge.yml` rewritten (fixes F1).
  - `seo-implement.yml`: approver permission check (fixes F2), kill switch, PR labelled with the kind of change.
  - `seo-release.yml`: kill switch (F3).
  - Tests: `test/autonomy.test.mjs` (7) and new assertions in `test/workflows.test.mjs`.
- **Documentation:** D17 in DECISIONS; `CLAUDE.md`; `departments/README.md`; `docs/strategy.md`; `docs/jobs.md`; root `CHANGELOG.md`.
- **Checks:** `npm test` 298/298; Python OK; YAML parse of all templates; `bash -n` on the changed run scripts.
- **Not run on GitHub.** Not pushed (GitHub writes refused in this environment).

## 2026-10-19 (D16: shared skills)
- **Code:**
  - `src/core/agents.mjs` gains `listSkills()`.
  - `src/cli/init.mjs` copies skills to `<dataDir>/skills/<name>/SKILL.md`.
  - `scripts/build-site.mjs` links skill pages to GitHub.
  - Tests: two-way skills consistency (`test/agents.test.mjs`) and skills present after `init` (`test/site-profile.test.mjs`).
- **Product content:**
  - `departments/skills/answer-first-copy/SKILL.md` and `departments/skills/digital-pr/SKILL.md`.
  - "Read first" skill references in the drafter, refresher, snippet-optimizer, ai-search-agent, editor, link-builder and entity-reputation; small method wording changes pointing to the skills.
  - Org chart skills section; `CLAUDE.md` layout line.
- **Checks:** `npm test` 289/289. Not pushed (GitHub 403 again at session start).

## 2026-10-18, night (D16 step 5: log analyst)
- **Code:**
  - New `src/analysis/logs.mjs` and `src/jobs/logs.mjs` (registered as `logs`; DNS verify uses `node:dns`, gz via `node:zlib`, no dependencies).
  - New `departments/technical/agents/seo-log-analyst.md`.
  - Router rule (medium crawl findings, fix phase); `team` passes `logs.json`.
  - `src/jobs/audit.mjs` compact pages gain `noindex`.
  - `src/cli/init.mjs` adds `seo-autopilot/logs/` to `.gitignore` (idempotent, checked by running init twice).
  - Config validation and schema for `site.logs.dir`.
  - Tests: `test/logs.test.mjs` (6); agent count 30.
- **Documentation:** a "Reading your server logs" section in `knowledge/indexing-and-crawl-diagnosis.md`; `docs/jobs.md` row; org chart; Technical charter; root `CHANGELOG.md`.
- **Checks:** `npm test` 288/288; Python OK; `go test ./...` ok.
- **Not checked:** real logs, live DNS verification. Not pushed (GitHub 403).

## 2026-10-18, night (D16 step 5: backlink auditor)
- **Code:**
  - New `src/analysis/inbound.mjs` and `src/jobs/inbound.mjs` (registered as `inbound`).
  - New `departments/authority/agents/seo-backlink-auditor.md`.
  - Router rules for reclaim (fix phase) and review (grow phase), with targets.
  - `team` passes `inbound.json`.
  - Config validation and schema for `site.inbound.dir`.
  - `seo-weekly.yml` gets a `run inbound` step.
  - Tests: `test/inbound.test.mjs` (6); agent count 29; coverage test includes inbound.
- **Documentation:**
  - `knowledge/link-building-and-digital-pr.md` gets an "Auditing the links you already have" section.
  - `docs/jobs.md` row, org chart, Authority charter, root `CHANGELOG.md`.
- **Checks:** `npm test` 280/280; Python 23 OK.
- **Not checked:** a real Search Console export. Not pushed (GitHub 403).

## 2026-10-18, night (D16 step 3: work orders)
- **Code:**
  - New `src/analysis/work-orders.mjs`, `src/jobs/work.mjs` (registered as `work`) and `agentFacts()` in `src/core/agents.mjs`.
  - `src/analysis/agent-router.mjs`: steps carry all target paths; `SITE_WIDE_RULES` are whole-site.
  - `src/jobs/team.mjs` writes `work-orders.json` and validates it (throws on inconsistency).
  - `templates/workflows/seo-check.yml`: full-history checkout, plus a facts step on changed `.json`/`.md`/`.mdx` files outside `seo-autopilot/`, made pipefail-safe.
  - Tests: `test/work-orders.test.mjs` (9).
- **Documentation:** `docs/jobs.md` rows for `team` and `work`; root `CHANGELOG.md`.
- **Checks:**
  - `npm test` 272/272;
  - a manual simulation of the facts step on a temp repo flagged "47%";
  - `init` SPEC substitution.
- Not pushed (GitHub 403).

## 2026-10-18, night (D16 step 2: ownership and inputs)
- **Code:**
  - New `departments/content/agents/seo-internal-linker.md`.
  - `src/analysis/agent-router.mjs`:
    - orphan, deep and generic-anchor findings and `links.json` go to the internal-linker;
    - heading rules go to the snippet-optimizer;
    - merged steps keep every instruction;
    - entity prompt briefs the schema engineer.
  - Inputs updated in snippet-optimizer (also the heading method step), compliance-auditor, technical-fixer, ai-search-agent, strategist and redirect-guardian. Ownership lines added to entity-reputation and ai-search-agent.
  - Tests: router-to-Inputs coverage test; counts now 28; `test/quality.test.mjs` heading-routing test updated.
- **Checks:** `npm test` 262/262; Python 23 OK. Not pushed (GitHub 403).

## 2026-10-18, night (D16 step 1: departments)
- **Code:**
  - Agents moved with `git mv` into `departments/{command,research,technical,content,authority,ai-search,verticals,quality}/agents/`, plus a `department:` front-matter line.
  - New `src/core/agents.mjs`. Updated `src/cli/init.mjs`, `scripts/build-site.mjs` (site grouped by department; `../docs` links go to GitHub), `test/agents.test.mjs` (department, uniqueness, charter and plugin-list tests), the Python test fixtures, `package.json` files and `.claude-plugin/plugin.json` (explicit agents list).
- **Documentation:**
  - `departments/README.md` (org chart) and 8 charters.
  - `CLAUDE.md` layout lines, `docs/agents.md`, `docs/content-automation.md`, and the root `CHANGELOG.md` Unreleased entry.
  - Earlier the same evening: `docs/research/AGENT-AUDIT-2026-10-18.md`, `docs/research/REFERENCES.md` (108 links, all search-result-only because page fetches were blocked), `docs/architecture/DEPARTMENTS.md` and D16.
- **Checks:** `npm test` 260/260; `python3 -m unittest discover -s tests` 23 OK; `init` and `upgrade --diff` in a temp repo.
- **Not pushed:** GitHub writes return 403 in this session.

## 2026-10-18, evening (release finished by the owner)
- **Deployment actions (by the owner, in the GitHub web UI):**
  - Published the Release `v2.14.0` (tag at `f10f3b3`).
  - Merged seo-autopilot#9 and erudience-flow-engine#78.
- **Verified by this session:** latest release `v2.14.0`. Later, after the owner moved them from a terminal: `v2.14.0`, `v2` and `v2-stable` all at `f10f3b3` (GitHub API reads).
- **Failed (session access):**
  - Merging, marking ready, pushing workflow files and creating refs all returned 403.
  - A proposed manual-run release workflow was therefore not pushed.
- **Documentation:** STATUS updated.

## 2026-10-20 (v2.15.0 prepared on branch `feat/refinements-pace-thin-lang`)
- **Code changes:** `src/analysis/scope.mjs` (thinIgnore/retired path patterns, trailing-slash check, small language filter), `applyDates` in `src/adapters/index.mjs` and `run pace --apply`, `metaChanges` and `run experiments log-git <ref>`, wiring in `audit`, `daily`, `digest`, `indexing-queue`, `research`; config validation and schema for `thinIgnore`, `retired`, `language`.
- **Documentation:** root `CHANGELOG.md` 2.15.0, `docs/configuration.md`, roadmap brief 09 statuses.
- **Checks:** `npm test`: 265 pass, 0 fail (new `test/scope.test.mjs`, 9 offline tests). Not run: live Search Console, a real `pace --apply` on a production content repository, `log-git` against a real history. These need a real site checkout.
- **Deployment:** not released yet. v2.14.0 tags are also still unpushed (see the entry below), so the release must push `v2.15.0`, `v2` and `v2-stable` together once this branch is merged.

## 2026-10-18, later (release v2.14.0, partial)
- **Deployment actions:**
  - Version bumped to 2.14.0; `CHANGELOG.md` section added; site regenerated (commit `e7668d9`).
  - Gate passed: `npm test` 258 of 258, `go vet`/`go test`, Python unittest.
  - PR #8 marked ready and merged into `main` with a merge commit (`f10f3b3`); tests re-run on `main`: 258 of 258.
- **Failed:**
  - Pushing tags `v2.14.0`, `v2` and `v2-stable` was refused by the session's git proxy; there is no API tool to create tags.
  - The release is therefore incomplete: no GitHub Release, and the moving tags remain on v2.13.0.
  - Commands for the owner are in STATUS.

## 2026-10-18, later (Erudience consent fix)
- **Code:**
  - Repository: erudience-flow-engine, branch `claude/hopeful-euler-662mu5`, commit `162906d`, draft PR https://github.com/bishal-paul-git/erudience-flow-engine/pull/78.
  - Change: `src/lib/consent.ts`. `setConsent("denied")` now reloads whenever measurement code is on the page (`#ga-script`, `[data-custom-head]`, `#custom-body-code`) instead of checking the stored choice, which "Cookie settings" had already cleared.
- **Evidence** (headless Chromium, local production build, real GA replaced by its marker element because Supabase is unreachable):
  - Before: Accept, then Cookie settings, then Reject gave no reload and left the tag on the page.
  - After: the page reloads and the tag is gone.
  - First-visit Reject: no reload.
  - eslint passes.
  - tsc: the same 4 pre-existing errors in `DynamicWorkflowPage.tsx` with and without the change.
- **Deployment:** none. The owner merges; the live site is checked afterwards.

## 2026-10-18, later (brief 01, item 7: render job)
- **Code:**
  - `src/analysis/render.mjs` (pure) and the `src/jobs/render.mjs` job (Playwright optional).
  - `blockText()` and `mainScope()` in `src/audit/extract.mjs`.
  - Router: a technical-fixer step; team wiring; opt-in weekly step (`SEO_RENDER`); `docs/jobs.md`.
  - Tests: `test/render.test.mjs` (7). One is an end-to-end run with real headless Chromium against a local server: a one-at-a-time FAQ and a stale sentence.
- **Tests:** `npm test` 258 of 258. In this container the end-to-end render test ran (Playwright found). In CI it skips when Playwright is not installed.
- **Real-world check** (Erudience local build, all 127 pages, real Chromium):
  - The first version flagged 126 pages, almost all false alarms. Four fixes, in order:
    1. Blocks were run together in the delivered text, so headings, breadcrumbs and paragraphs became one "sentence".
    2. `innerText` drops hidden content.
    3. FAQ answers only enter the DOM when opened: a custom accordion with no ARIA.
    4. A one-at-a-time accordion closes the previous answer.
  - The fixes: one line per block; full DOM text; open `<details>`, ARIA disclosures and question-style buttons; merge text after every click.
  - Final result:
    - 10 pages with prerendered prose the live page does not show.
    - 89 pages with label or heading wording differences only (low).
    - 10 pages where most text appears only after JavaScript.
    - 0 load errors.
  - Confirmed examples of real drift:
    - `/about`: the origin story is worded differently.
    - `/privacy`: the prerendered "why, and the choices you have" vs the live "why we collect it, and the choices you have. We aim to collect only what we need."
    - `/ai-readiness-checklist`: the questions are revealed step by step by the tool. This is a known limit: the check cannot step through tools.
  - Erudience's own `check-static-content.mjs` passes on the same build, so it misses the drift above.
- **Limits:**
  - The local build may lack Supabase-backed content (network blocked).
  - Nothing was checked against the live erudience.com.
- **Deployment:** none.

## 2026-10-18, later (brief 01, item 6: links job)
- **Code:**
  - `relatedLinks()` in `src/audit/links.mjs`.
  - The `src/jobs/links.mjs` job.
  - `audit.json` pages gain `links` (internal, deduplicated).
  - Router: a refresher step; team wiring; weekly step; UI allow-list; `docs/jobs.md`.
  - Tests: `test/links.test.mjs` (3).
- **Tests:** `npm test` 250 of 250.
- **Real-world check** (Erudience local build, 127 pages):
  - At the default threshold (2 or fewer inbound), 0 suggestions; only 1 page qualifies.
  - At 6 or fewer, the first version produced navigation noise: home, about and services pages suggested as link sources, on words like "one".
  - Fixed by ignoring links on half or more of the pages and words in half or more of the titles.
  - After the fix: 60 suggestions for 22 pages, mostly blog to blog on shared topics. A few remain weak; the report presents them as suggestions only.
- **Deployment:** none.

## 2026-10-18, later (brief 01, items 4 and 5: consent and conversion recipes, conversions job)
- **Code and content:**
  - New playbooks: `knowledge/consent-banner-recipe.md` and `knowledge/conversion-tracking-recipe.md`, listed in the playbooks index. They are top-level files, not a `knowledge/recipes/` folder, because the site builder reads `knowledge/` flat.
  - Conversions code: `src/lib/ga4.mjs`, `src/analysis/conversions.mjs`, `src/jobs/conversions.mjs`.
  - Wiring: config `conversions.events` (schema and validation), a weekly workflow step, `docs/jobs.md`.
  - Tests: `test/recipes.test.mjs` (6).
- **Tests:** `npm test` 246 of 246.
- **Finding (Erudience production code, static reading of `src/lib/consent.ts`, `components/layout/Footer.tsx` and `components/ScriptInjector.tsx`):**
  - Withdrawing consent through "Cookie settings" does not reload the page. `reopenConsent()` removes the stored choice, so `setConsent("denied")` sees no previous "granted".
  - `ScriptInjector` only acts when consent is granted, so GA, Clarity and custom code keep running for the rest of the session.
  - Not reproduced in a browser.
  - Reported as a separate suggested task; no Erudience change made.
- **Not verified:** the GA4 Admin API key-events call against a real property (no Google key in this environment).
- **Deployment:** none.

## 2026-10-18, later (brief 01, item 3: facts guard)
- **Code:**
  - `src/analysis/facts.mjs` (pure) and the `src/jobs/facts.mjs` job.
  - `contentFiles()` exported from `src/adapters/index.mjs`.
  - `site.facts` in the schema and validation.
  - Router: a fact-checker step; team wiring; weekly workflow step; fact-checker agent text; `docs/jobs.md`.
  - Tests: `test/facts.test.mjs` (8).
- **Tests:** `npm test` 239 of 239.
- **Real-world check** (Erudience `a644824`, scratch copy):
  - Erudience's `validate-content.mjs` reports 0 errors.
  - Product `checkFacts` over the same 13 collections: 4 unverified (2 prices in `products[1].pricingNote`, and "85%" twice in `products[2]`), 13 verified.
  - The 4 are genuine gaps. The old rule passes any number in a string that contains any verified fact: `ctx.includes(m[0])` is always true.
  - False positives found on the way ("used by", "our clients", and sentence context cut at decimal points) were fixed before commit.
  - The real job was also run with Erudience's own config plus `facts.file` set to `src/content/verified-facts.json`. That config edit was made in the scratch copy only. It gave the same 4 claims.
- **For the Erudience PR:**
  - Set `facts.file` to `src/content/verified-facts.json`, and include the products and services content files.
  - The 4 claims need the owner to confirm the prices and the 85% wording, or remove them. Not done here: that is a content decision for the owner.
- **Deployment:** none.

## 2026-10-18, later (brief 01, item 2: redirect tooling)
- **Code:**
  - `src/analysis/redirects.mjs` (pure) and `src/jobs/redirects.mjs`, plus the `redirects` CLI command.
  - `site.redirects` in the schema and validation; `paths.redirects` in the config.
  - Router input and team wiring; weekly workflow step; redirect guardian agent text; `docs/jobs.md`.
  - Tests: `test/redirects.test.mjs` (11), including smoke and check jobs against local HTTP servers.
- **Tests:** `npm test` 230 of 230.
- **Real-world check** (Erudience `a644824`, local build, scripts in the scratchpad):
  - Erudience's own `check-redirects.mjs` reports ok with 2 waiting targets.
  - The product's check on the converted map flags the same 2.
  - A raw conversion without filtering shows Erudience's `retired-urls.txt` lists 10 live pages and 87 already-redirected URLs. Erudience's generator filters these silently; the product reports them.
  - Generated Apache 301 rules: 105 in both, identical.
  - Exact 410 lists: both empty. Every retired URL is live, redirected or inside a retired section.
- **Not done:**
  - A live smoke test against erudience.com (network blocked).
  - An Apache or nginx run of the generated rules (no web server in the container).
  - Erudience's committed `public/.htaccess` differs by 2 lines from a fresh generation. The likely reason is that the local build lacked Supabase-backed pages, so those 2 targets were "waiting" locally. Not verified.
- **Deployment:** none.

## 2026-10-18, later (brief 01, item 1: heading and meta audits)
- **Code:**
  - `headingOutline` in `src/audit/extract.mjs`, mirrored in `engines/go/extract.go` and `engines/go/main.go`.
  - Five rules in `src/audit/rules.mjs`, with recipes in `knowledge/audit-fix-recipes.md`.
  - `src/analysis/quality.mjs` and the `src/jobs/quality.mjs` job (registry, UI allow-list, weekly workflow step).
  - Router: a refresher group, a quality input, and the duplicate-agent fix.
  - `audit.json` pages gain three fields.
  - Tests: `test/quality.test.mjs` (12 tests); the Go parity test now compares headings.
- **Tests:** `npm test` 218 of 218; `go vet` and `go test` ok; Python 23 ok.
- **Real-world check** (scripts in the session scratchpad, not committed):
  - Erudience `a644824` was built locally with `vite build`, giving 127 prerendered pages.
  - That build was served on localhost and crawled with the product audit, using both the Node and Go engines.
  - On the same `dist/`, Erudience's own `audit-headings.mjs` and `audit-meta.mjs` were run for comparison.
  - Results:
    - Section averages identical for all 17 sections.
    - `h1-long`: the same 7 pages.
    - Generic H2s: Erudience flags "What we do" and "Industries"; the product flags neither, by design. "What we do" was then added to the product's list.
    - The page with fewer than 2 H2s (`/auth`) is not flagged by the product, because it is under 600 words (deliberate).
    - Keyword matcher: 320 of 321 decisions agree with Erudience's script.
  - The top-query check was run on Erudience's real Search Console rows from its `seo-data` branch (window 2026-09-19 to 2026-10-16, 278 rows), fetched into the scratchpad only: 8 pages had a query with 20+ impressions, and 4 were flagged.
- **Limits:**
  - The live erudience.com was unreachable (environment proxy 403), so the check used a local build, not production.
  - Erudience's `npm ci` fails because its lockfile is out of sync with `package.json`; `npm install` was used in the scratch copy.
  - No Erudience PR was opened yet.
- **Deployment:** none.

## 2026-10-18 (cloud session, branch `claude/hopeful-euler-662mu5`)
- **Documentation:**
  - Phase 0 audit of SEO Autopilot in `PHASE-0-AUDIT.md`: baseline, data flow from onboarding to measurement, findings F1 to F10, reuse matrix.
  - Proposed architecture decisions D1 to D11 in `DECISIONS.md`.
  - `docs/evals.md`; STATUS rewritten.
- **Code (brief 04, first part):** deterministic graders `src/analysis/evals.mjs`, script `scripts/evals.mjs`, cases `test/evals/cases.json`, tests `test/evals.test.mjs`. Root `CHANGELOG.md` has an `## Unreleased` entry; no version bump.
- **Tests:**
  - Clean clone of `8d7b62c`: `npm test` 197 pass; Go ok; Python 23 ok.
  - This branch: `npm test` 206 pass.
  - No live provider calls.
- **Access:** at first, marketingmouse, feed-to-site-magic, keel and erudience-flow-engine were not accessible and the push was refused with a 403. After the owner granted access, the push succeeded (draft PR https://github.com/bishal-paul-git/seo-autopilot/pull/8) and all four repositories were cloned.
- **Documentation:** source audits added as PHASE-0-AUDIT §5, findings M1-M8 and N1-N8, with reuse-matrix rows. Decisions D12-D15 added. Audited SHAs: marketingmouse `e115eac`, feed-to-site-magic `f72276c`, keel `92195e1`, erudience-flow-engine `a644824`. These are static reviews; nothing in those repositories was run or changed.
- **Deployment:** none.

## 2026-10-18
- Documentation only: merged the owner's `CLAUDE.md` handoff with the product guide; added `docs/strategy.md` and `docs/roadmap/` (nine session briefs); added these status files. Tests: `npm test` 196 pass, 1 skipped. Deployment: none.

## 2026-10-14 to 2026-10-17
- Code: v2.10.0 (12 agents, 4 playbooks), v2.11.0 (site profile, agent routing, 9 agents, 6 playbooks), v2.12.0 (init and weekly workflow give any project the whole team), v2.13.0 (consent, ymyl, pace, citations jobs). Each released by tag after `npm test`; CI, release and pages workflows succeeded.
- Verification beyond tests: profile detection tried on 12 live sites; consent check run against live Erudience (found its new banner after a heuristic fix); ymyl and pace run on Erudience data; 8 agents run on Erudience in report-only mode.
- Not verified: `citations` against real provider APIs.
- Deployment actions: tags and GitHub Releases only; Erudience workflow files updated by its own PRs.

## 2026-11-03
- Code: v2.22.1. The JSON content adapter uses an entry's own `path` over the route `urlPattern` (`urlFor` in `src/adapters/index.mjs`). Test added in `test/adapters.test.mjs`; `npm test` 471 pass, 0 fail (local).
- Why: on Erudience `/partners/agencies` (release date 26 Oct) stayed 404 for a day because the release job could not see the page (hub and nested pages do not fit `/{section}/{slug}`), so no rebuild was triggered.
- Documentation: `docs/configuration.md`, root `CHANGELOG.md`.
- Deployment actions: none yet in this entry; release tag and the Erudience config change are recorded in STATUS once done.
