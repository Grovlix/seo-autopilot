// The per-call timeout of the DataForSEO cost guard (`post(path, tasks, { timeoutMs })`) and the stale-reservation window that
// must outlast the longest allowed call.
import test from "node:test";
import assert from "node:assert/strict";
import { BudgetError, DFS_TIMEOUTS, createCostGuard, estimateCost, memoryLedger } from "../src/lib/dataforseo.mjs";
import { DFS_ENV } from "./dfs-fixtures.mjs";

const SERP = "serp/google/organic/live/advanced";
const AI_MODE = "serp/google/ai_mode/live/advanced";
const T0 = Date.parse("2026-11-26T10:00:00Z");
const M = "2026-11";
const quiet = async () => ({ sent: false });
const jsonRes = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
const paidRes = (c) => jsonRes({ status_code: 20000, cost: c, tasks: [{ status_code: 20000, cost: c, result: [{ items: [] }] }] });
const balanceRes = () => jsonRes({ tasks: [{ status_code: 20000, result: [{ money: { balance: 100 } }] }] });

/** Records the ms of every AbortSignal.timeout(ms) made while `fn` runs, keyed by what the request was. */
async function timeoutsDuring(t, fn) {
  const seen = [];
  let last = null;
  const real = AbortSignal.timeout.bind(AbortSignal);
  t.mock.method(AbortSignal, "timeout", (ms) => { last = ms; return real(ms); });
  const f = async (url, init = {}) => {
    seen.push({ kind: String(url).endsWith("/appendix/user_data") ? "balance" : "paid", ms: last });
    return String(url).endsWith("/appendix/user_data") ? balanceRes() : paidRes(0.004);
  };
  await fn(f);
  return seen;
}

test("timeout: the default stays 30 s for a paid call and for the balance read", async (t) => {
  assert.equal(DFS_TIMEOUTS.defaultMs, 30000);
  const seen = await timeoutsDuring(t, async (f) => {
    const g = createCostGuard({ cfg: { monthlyCapUsd: 1 }, env: { ...DFS_ENV, DATAFORSEO_LOGIN: "timeout-default" }, fetch: f, ledger: memoryLedger(), notify: quiet });
    await g.post(SERP, { depth: 10 });
    await g.post(SERP, { depth: 10 }, {});
    await g.post(SERP, { depth: 10 }, { estimateUsd: 0.01 });
  });
  assert.deepEqual(seen, [{ kind: "balance", ms: 30000 }, { kind: "paid", ms: 30000 }, { kind: "paid", ms: 30000 }, { kind: "paid", ms: 30000 }]);
});

test("timeout: a per-call timeoutMs is used for that paid call only (the balance read and other calls keep 30 s)", async (t) => {
  const seen = await timeoutsDuring(t, async (f) => {
    const g = createCostGuard({ cfg: { monthlyCapUsd: 1 }, env: { ...DFS_ENV, DATAFORSEO_LOGIN: "timeout-option" }, fetch: f, ledger: memoryLedger(), notify: quiet });
    await g.post(AI_MODE, [{ keyword: "q" }], { timeoutMs: 150000 });
    await g.task(SERP, { keyword: "q" }, { timeoutMs: 180000, estimateUsd: 0.01 });
    await g.post(SERP, { keyword: "q" }, { timeoutMs: 30000 });
    await g.post(SERP, { keyword: "q" });
  });
  assert.deepEqual(seen, [{ kind: "balance", ms: 30000 }, { kind: "paid", ms: 150000 }, { kind: "paid", ms: 180000 }, { kind: "paid", ms: 30000 }, { kind: "paid", ms: 30000 }]);
});

test("timeout: values outside 30000-180000 (or not whole numbers) are refused before any request, reservation or ledger change", async () => {
  const reqs = [];
  const f = async (url, init = {}) => { reqs.push(init.method || "GET"); return String(url).endsWith("/appendix/user_data") ? balanceRes() : paidRes(0.004); };
  const ledger = memoryLedger();
  const g = createCostGuard({ cfg: { monthlyCapUsd: 1 }, env: { ...DFS_ENV, DATAFORSEO_LOGIN: "timeout-refuse" }, fetch: f, ledger, notify: quiet });
  for (const bad of [29999, 180001, 0, -1, 1e9, 60000.5, NaN, Infinity, "60000", null, true, {}]) {
    await assert.rejects(() => g.post(SERP, { depth: 10 }, { timeoutMs: bad }), (e) => e instanceof BudgetError && e.reason === "invalid-config" && /timeoutMs must be a whole number of milliseconds from 30000 to 180000/.test(e.message) && /No request was sent/.test(e.message), `timeoutMs ${String(bad)}`);
  }
  assert.deepEqual(reqs, [], "nothing was requested, not even the balance");
  assert.deepEqual(ledger.data.months, {});
  assert.deepEqual(ledger.data.reserved, {});
  // the edges are allowed
  await g.post(SERP, { depth: 10 }, { timeoutMs: 30000 });
  await g.post(SERP, { depth: 10 }, { timeoutMs: 180000 });
  assert.equal(reqs.filter((x) => x === "POST").length, 2);
});

test("timeout: the stale-reservation window outlasts the longest call a live run can make", () => {
  const { defaultMs, maxMs, maxReservationLifeMs, staleReservationMs } = DFS_TIMEOUTS;
  assert.equal(maxMs, 180000);
  assert.ok(maxReservationLifeMs >= defaultMs + maxMs, "balance read + the longest request");
  assert.ok(staleReservationMs > maxReservationLifeMs, `${staleReservationMs} > ${maxReservationLifeMs}`);
  assert.ok(staleReservationMs >= 10 * 60 * 1000, "never shorter than before (10 minutes)");
  assert.ok(Object.isFrozen(DFS_TIMEOUTS));
});

test("timeout: a call that runs for the longest allowed time keeps its reservation; another guard counts it in flight, not as stale spend", async () => {
  let clock = T0;
  const now = () => new Date(clock);
  const ledger = memoryLedger();
  const env = { ...DFS_ENV, DATAFORSEO_LOGIN: "timeout-window" };
  let inner = null, during = null;
  const est = estimateCost(SERP, { depth: 10 });
  const f = async (url, init = {}) => {
    if (String(url).endsWith("/appendix/user_data")) return balanceRes();
    if (!inner) {
      // A's request: the whole reservation life passes (balance read, the longest request, the lock wait for the record).
      clock += DFS_TIMEOUTS.maxReservationLifeMs;
      inner = createCostGuard({ cfg: { monthlyCapUsd: 1 }, env, fetch: f, ledger, notify: quiet, now });
      await inner.post(SERP, { depth: 10 });
      during = structuredClone(ledger.data);
      return paidRes(0.004);
    }
    return paidRes(0.002); // B's request
  };
  const a = createCostGuard({ cfg: { monthlyCapUsd: 1 }, env, fetch: f, ledger, notify: quiet, now });
  await a.post(SERP, { depth: 10 }, { timeoutMs: DFS_TIMEOUTS.maxMs });
  assert.equal(Object.keys(during.reserved).length, 1, "A's reservation was still open while B ran");
  assert.equal(Object.values(during.reserved)[0].usd, est);
  assert.equal(during.months[M].calls, 1, "only B's call was recorded while A was in flight");
  assert.equal(during.months[M].estimatedCalls, undefined, "A's reservation was not turned into estimated spend");
  assert.equal(during.months[M].usd, 0.002);
  const m = ledger.data.months[M];
  assert.deepEqual([m.calls, m.usd, m.estimatedCalls], [2, 0.006, undefined], "each call counted once, at its real cost");
  assert.deepEqual(ledger.data.reserved, {});
});

test("timeout: a reservation of a process that died is still counted at its estimate once the window has passed", async () => {
  const at = T0;
  const ledger = memoryLedger({ version: 1, months: {}, reserved: { dead: { usd: 0.01, at, job: "aeo", endpoint: AI_MODE } } });
  const f = async (url) => (String(url).endsWith("/appendix/user_data") ? balanceRes() : paidRes(0.004));
  const env = { ...DFS_ENV, DATAFORSEO_LOGIN: "timeout-dead" };
  // At the edge of the window it is still in flight (counted against the cap, not yet spend).
  const g1 = createCostGuard({ cfg: { monthlyCapUsd: 1 }, env, fetch: f, ledger, notify: quiet, now: () => new Date(at + DFS_TIMEOUTS.staleReservationMs) });
  await g1.post(SERP, { depth: 10 });
  assert.ok(ledger.data.reserved.dead, "not stale at exactly the window");
  assert.equal(ledger.data.months[M].estimatedCalls, undefined);
  const g2 = createCostGuard({ cfg: { monthlyCapUsd: 1 }, env, fetch: f, ledger, notify: quiet, now: () => new Date(at + DFS_TIMEOUTS.staleReservationMs + 1) });
  await g2.post(SERP, { depth: 10 });
  assert.equal(ledger.data.reserved.dead, undefined);
  const m = ledger.data.months[M];
  assert.deepEqual([m.calls, m.estimatedCalls, m.jobs.aeo.endpoints[AI_MODE].usd], [3, 1, 0.01], "counted as spent at its estimate");
});

test("timeout: an in-flight long call is counted against the cap by another guard", async () => {
  let clock = T0;
  const now = () => new Date(clock);
  const ledger = memoryLedger({ version: 1, months: { [M]: { usd: 0.99, calls: 1, jobs: {} } } });
  const env = { ...DFS_ENV, DATAFORSEO_LOGIN: "timeout-cap" };
  let refused = null, first = true;
  const f = async (url) => {
    if (String(url).endsWith("/appendix/user_data")) return balanceRes();
    if (first) {
      first = false;
      clock += DFS_TIMEOUTS.maxMs;
      const b = createCostGuard({ cfg: { monthlyCapUsd: 1 }, env, fetch: f, ledger, notify: quiet, now });
      refused = await b.post(SERP, { depth: 10 }).then(() => null, (e) => e);
    }
    return paidRes(0.004);
  };
  const a = createCostGuard({ cfg: { monthlyCapUsd: 1 }, env, fetch: f, ledger, notify: quiet, now });
  await a.post(SERP, { depth: 10 }, { timeoutMs: DFS_TIMEOUTS.maxMs });
  assert.equal(refused?.reason, "monthly-cap", "0.99 + 0.007 (A in flight) + 0.007 > 1");
  assert.equal(refused.details.inFlight, 0.007);
});
