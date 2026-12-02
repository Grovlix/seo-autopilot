// WordPress body conversion (src/cms/wp-html.mjs): HTML -> Markdown -> HTML, what survives and what does not.
import { test } from "node:test";
import assert from "node:assert/strict";
import { htmlToMarkdown, markdownToHtml, blocksOf, decodeEntities, roundTrip, RAW_OPEN, RAW_CLOSE } from "../src/cms/wp-html.mjs";
import { RECORDED } from "./fixtures/fake-wordpress.mjs";

const same = (a, b) => assert.deepEqual(blocksOf(a), blocksOf(b));
const md = (html) => htmlToMarkdown(html).markdown;

test("common blocks convert to Markdown and back to equivalent HTML", () => {
  const html = [
    `<h2 class="wp-block-heading" id="intro">Intro &amp; <em>basics</em></h2>`,
    `<p class="wp-block-paragraph">Some <strong>bold</strong>, <b>also bold</b>, <em>italic</em>, <i>also</i>, <code>x = 1</code> and a <a href="https://example.com/a_b(c)">link_here</a>.</p>`,
    `<p>Line one<br>line two<br />line three</p>`,
    `<ul class="wp-block-list"><li>One</li><li>Two <strong>bold</strong><ul><li>Nested</li></ul></li></ul>`,
    `<ol><li>First</li><li>Second<ol><li>Inner</li></ol></li></ol>`,
    `<blockquote class="wp-block-quote"><p>Quoted one.</p><p>Quoted two.</p></blockquote>`,
    `<hr class="wp-block-separator"/>`,
    `<pre class="wp-block-code"><code>const a = "&lt;b&gt;";\n  indented ` + "``" + ` ticks</code></pre>`,
    `<figure class="wp-block-image"><img src="https://example.com/x.png" alt="An image [1]"/></figure>`,
    `<p>Inline <img src="/i.png" alt="i"> image and <a href="/p"><strong>bold link</strong></a>.</p>`,
    `<h3>Plain heading</h3>`,
  ].join("\n");
  const r = htmlToMarkdown(html);
  assert.equal(r.opaque, 0, JSON.stringify(r.problems));
  assert.ok(r.roundTrip.ok, `differences at ${r.roundTrip.differences}`);
  assert.match(r.markdown, /^## Intro & _basics_ \{#intro\}$/m);
  assert.match(r.markdown, /^- Two \*\*bold\*\*\n  - Nested$/m);
  assert.match(r.markdown, /^1\. First\n2\. Second\n   1\. Inner$/m);
  assert.match(r.markdown, /^> Quoted one\.\n>\n> Quoted two\.$/m);
  assert.match(r.markdown, /^Line one\\\nline two\\\nline three$/m);
  assert.match(r.markdown, /\[link\\_here\]\(https:\/\/example\.com\/a_b\\\(c\\\)\)/);
  assert.match(r.markdown, /^!\[An image \\\[1\\\]\]\(https:\/\/example\.com\/x\.png\)$/m);
  same(markdownToHtml(r.markdown), html);
});

test("Arabic text and Markdown-looking characters survive unchanged", () => {
  const html = `<p>أفضل 5 تطبيقات | السعر * التقييم _ [ملاحظة] {x} &lt;b&gt;</p>\n<p># ليس عنوانا</p>\n<p>- ليس قائمة</p>\n<p>1. ليس رقما</p>\n<p>> ليس اقتباسا</p>`;
  const r = htmlToMarkdown(html);
  assert.equal(r.opaque, 0);
  assert.ok(r.roundTrip.ok, `differences at ${r.roundTrip.differences}`);
  // Nothing in the text turns into structure: no table, heading, list or quote on the way back.
  const back = markdownToHtml(r.markdown);
  assert.doesNotMatch(back, /<(h1|ul|ol|blockquote|table)/);
  assert.match(back, /أفضل 5 تطبيقات \| السعر \* التقييم _ \[ملاحظة\] \{x\} &lt;b&gt;/);
});

test("unsupported blocks are kept verbatim as raw HTML and come back byte for byte", () => {
  const table = `<table class="x"><tr><td>a</td></tr></table>`;
  const div = `<div class="info-box"><p>Box <span class="highlight">text</span></p></div>`;
  const html = `<p>Before.</p>\n${table}\n${div}\n<p class="custom">styled</p>\n<p><a href="/x" target="_blank" rel="noopener">new tab</a></p>\n<figure class="wp-block-image size-full"><img src="/a.png" alt="" class="wp-image-54" width="10"/></figure>\n<script>var a = "<p>";</script>`;
  const r = htmlToMarkdown(html);
  assert.equal(r.opaque, 6);
  assert.ok(r.roundTrip.ok);
  for (const raw of [table, div, `<script>var a = "<p>";</script>`]) assert.ok(r.markdown.includes(`${RAW_OPEN}\n${raw}\n${RAW_CLOSE}`), raw);
  assert.deepEqual(r.problems.map((p) => p.tag), ["table", "div", "p", "p", "figure", "script"]);
  assert.match(r.problems[2].reason, /class="custom"/);
  assert.match(r.problems[3].reason, /target="_blank"/);
  assert.ok(markdownToHtml(r.markdown).includes(table));
});

test("what does not survive: default block classes, b/i tag names, entities and whitespace (documented losses)", () => {
  const html = `<h2 class="wp-block-heading">Title</h2>\n\n<p>Tom&#8217;s <b>bold</b>   and <i>it</i>&nbsp;end</p>`;
  const back = markdownToHtml(md(html));
  assert.equal(back, `<h2>Title</h2>\n<p>Tom’s <strong>bold</strong> and <em>it</em> end</p>`);
  assert.ok(!back.includes("wp-block-heading"));
  same(back, html); // equal after normalizing: these are the only differences
});

test("the round-trip check catches a converter that would change a block", () => {
  // An empty paragraph and a <p> with only an image have no faithful Markdown form: kept raw, never silently changed.
  const r = htmlToMarkdown(`<p></p><p><img src="/a.png" alt="a"></p><p>ok</p>`);
  assert.equal(r.opaque, 2);
  assert.ok(r.roundTrip.ok);
  assert.deepEqual(blocksOf(markdownToHtml(r.markdown)), blocksOf(`<p></p><p><img src="/a.png" alt="a"></p><p>ok</p>`));
  // A Markdown that does not render back to the HTML is reported per block (here: a changed word, a lost link).
  assert.deepEqual(roundTrip(`<p>x</p><p>y</p><p><a href="/a">z</a></p>`, "x\n\ny2\n\nz\n"), { ok: false, differences: [1, 2] });
  assert.deepEqual(roundTrip(`<p>x</p>`, "x\n\nextra\n"), { ok: false, differences: [1] });
});

test("Markdown hand edits render as expected", () => {
  assert.equal(markdownToHtml("## New section\n\nA **new** paragraph\nwrapped.\n\n- a\n- b\n"), "<h2>New section</h2>\n<p>A <strong>new</strong> paragraph wrapped.</p>\n<ul>\n<li>a</li>\n<li>b</li>\n</ul>");
  assert.equal(markdownToHtml("![alt](/x.png)"), `<figure class="wp-block-image"><img src="/x.png" alt="alt" /></figure>`);
  assert.equal(markdownToHtml("ends with escaped backslash \\\\\nnext"), "<p>ends with escaped backslash \\ next</p>");
  assert.equal(markdownToHtml("_[a](https://x.test/a_b)_"), `<p><em><a href="https://x.test/a_b">a</a></em></p>`);
});

test("entities decode, unknown named ones stay", () => {
  assert.equal(decodeEntities("&amp;&#8217;&#x2019;&hellip;&unknown;&#0;"), "&’’…&unknown;&#0;");
});

test("every recorded post body round-trips; opaque blocks are counted", () => {
  const list = RECORDED.responses["/blog/wp-json/wp/v2/posts?per_page=100&_embed=wp:featuredmedia,wp:term"].body;
  assert.equal(list.length, 5);
  const summary = {};
  for (const p of list) {
    const r = htmlToMarkdown(p.content.rendered);
    assert.ok(r.roundTrip.ok, `post ${p.id}: differences at ${r.roundTrip.differences}`);
    summary[p.id] = { blocks: r.blocks, opaque: r.opaque };
  }
  // A post written in the block editor converts to Markdown blocks; a pasted HTML document stays one raw block.
  assert.equal(summary[135].opaque, 0);
  assert.ok(summary[133].blocks > 100 && summary[133].opaque === 1); // one <table>
  assert.ok(summary[64].opaque >= 1 && summary[64].blocks === summary[64].opaque);
});
