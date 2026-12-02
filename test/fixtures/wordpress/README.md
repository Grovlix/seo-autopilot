# Recorded WordPress REST responses

`recorded.json` holds public, unauthenticated GET responses of a live WordPress 7.1 blog with Yoast SEO (Arabic,
non-Latin percent-encoded slugs, one emoji slug), recorded on 2026-12-02 with curl, about 1.5 s apart, 12 requests.
Nothing was sent but GET, and no login was used. The data is what any visitor's browser gets from the same URLs.

Trimmed to what the tests read: the API index keeps name, description, url, home, namespaces and the names of the
authentication methods; posts keep their REST fields minus `yoast_head` (HTML), `yoast_head_json.schema`, `_links`,
`guid`, `meta` and `class_list`; embedded media and terms, categories and tags keep a few fields. Post bodies
(`content.rendered`) are complete. Response headers keep `content-type`, `x-wp-total` and `x-wp-totalpages`.

`test/fixtures/fake-wordpress.mjs` serves these by path and query (parameters in any order; a missing `page` is page 1,
as WordPress treats it). Anything not recorded is a 404, so a test that asks for something new fails instead of
reaching the network.
