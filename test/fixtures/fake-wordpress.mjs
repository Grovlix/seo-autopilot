// A fetch that answers from recorded WordPress REST responses (test/fixtures/wordpress/recorded.json), offline.
// Requests are matched on path + query (parameters in any order). Anything not recorded is a 404 with a note, and
// every request is logged with its method, so tests can prove the client only ever sends GET.

import { readFileSync } from "node:fs";

export const RECORDED = JSON.parse(readFileSync(new URL("./wordpress/recorded.json", import.meta.url), "utf8"));
export const API = `${RECORDED.origin}/blog/wp-json/`;

// WordPress serves page 1 when "page" is absent, so a missing page and page=1 are the same request.
const keyOf = (u) => { const x = new URL(u, RECORDED.origin); if (x.searchParams.has("per_page") && !x.searchParams.has("page")) x.searchParams.set("page", "1"); const q = [...x.searchParams].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)); return `${x.pathname}?${new URLSearchParams(q)}`; };

export function fakeWordPress({ responses = RECORDED.responses, override = {} } = {}) {
  const table = new Map(Object.entries({ ...responses, ...override }).map(([k, v]) => [keyOf(k), v]));
  const log = [];
  const fetch = async (url, init = {}) => {
    log.push({ method: init.method || "GET", url: String(url), headers: init.headers || {} });
    const hit = table.get(keyOf(String(url)));
    if (!hit) return new Response(JSON.stringify({ code: "not_recorded", message: `no recorded response for ${url}` }), { status: 404, headers: { "content-type": "application/json" } });
    if (hit.throws) throw hit.throws;
    const body = typeof hit.raw === "string" ? hit.raw : JSON.stringify(hit.body);
    return new Response(body, { status: hit.status, headers: hit.headers || {} });
  };
  return { fetch, log };
}

/** Deps for the cms commands: the fake fetch and a sleep that only records how long it was asked to wait. */
export function wpDeps(opts) {
  const f = fakeWordPress(opts);
  const slept = [];
  return { ...f, slept, deps: { fetch: f.fetch, sleep: async (ms) => { slept.push(ms); }, minDelayMs: 0 } };
}
