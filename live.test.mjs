import assert from 'node:assert/strict';
import test from 'node:test';
import './live.js';

// A stand-in for the game API that enforces the published rules.
function world({ answer } = {}) {
  let t = 1e12, chain = Promise.resolve(); const disk = new Map(), calls = [], win = {};
  const store = { getItem: k => disk.get(k) ?? null, setItem: (k, v) => disk.set(k, v), removeItem: k => disk.delete(k) };
  const locks = { request: (_, fn) => { const p = chain.then(fn); chain = p.catch(() => {}); return p; } };
  const cost = u => (u.endsWith('mat-details') ? 60 : u.endsWith('bases') ? 20 : u.endsWith('warehouses') ? 8 : u.endsWith('baseplans') ? 6 : 7);
  const reply = (status, body, h) => ({ ok: status === 200, status, headers: { get: k => h[k] ?? null }, json: async () => body });
  const fetch = async (url, o = {}) => {
    const key = o.headers?.Authorization, id = key ? 'key' : 'anon'; calls.push(url.split('/').pop());
    let w = win[id]; if (!w || w.end <= t) w = win[id] = { end: t + 600e3, left: key ? 500 : 200 };
    const special = answer?.(url, key); if (special) return reply(special.status, {}, special.headers || {});
    const sec = Math.ceil((w.end - t) / 1000);
    if (w.left < cost(url)) { w.end += 1000; return reply(429, {}, { 'Retry-After': sec + 1, 'Rate-Remaining': w.left, 'Rate-Reset': sec + 1 }); }
    w.left -= cost(url); const h = { 'Rate-Remaining': w.left, 'Rate-Reset': sec };
    return reply(200, url.endsWith('mat-details') ? { materials: [] } : url.endsWith('company') ? { id: 1, name: 'Co' } : [], h);
  };
  const tab = () => GTLive.create({ store, fetch, now: () => t, locks });
  return { tab, calls, win, pass: s => (t += s * 1000) };
}

test('five refreshes with a key, then it stops itself before the game has to', async () => {
  const w = world(), a = w.tab(); assert.equal(a.status('k').left, 5);
  for (let i = 0; i < 5; i++) { assert.equal((await a.refresh({ key: 'k', force: true })).error, null); assert.equal(a.status('k').left, 4 - i); w.pass(31); }
  const n = w.calls.length, r = await a.refresh({ key: 'k', force: true });
  assert.ok(r.error instanceof GTLive.Limited); assert.equal(w.calls.length, n); assert.ok(r.market);
  assert.ok(a.status('k').until > 0); w.pass(600); assert.equal(a.status('k').left, 5);
  assert.equal((await a.refresh({ key: 'k', force: true })).error, null);
});
test('three refreshes without a key', async () => {
  const w = world(), a = w.tab(); assert.equal(a.status('').left, 3);
  for (let i = 0; i < 3; i++) { await a.refresh({ force: true }); w.pass(31); }
  assert.ok((await a.refresh({ force: true })).error); assert.equal(w.calls.length, 3);
});
test('reloads and new tabs reuse data for ten minutes', async () => {
  const w = world(); for (let i = 0; i < 20; i++) await w.tab().refresh({ key: 'k' });
  assert.equal(w.calls.length, 5); w.pass(601); await w.tab().refresh({ key: 'k' }); assert.equal(w.calls.length, 10);
});
test('several tabs at once make one set of calls', async () => {
  const w = world(); await Promise.all([1, 2, 3].map(() => w.tab().refresh({ key: 'k', force: true }))); assert.equal(w.calls.length, 5);
});
test('quick repeat presses wait instead of calling', async () => {
  const w = world(), a = w.tab(); await a.refresh({ key: 'k', force: true }); w.pass(5);
  assert.ok((await a.refresh({ key: 'k', force: true })).error); assert.equal(w.calls.length, 5); assert.ok(a.status('k').waitUntil);
});
test('points spent by another tool are respected', async () => {
  const w = world(), a = w.tab(); await a.refresh({ key: 'k', force: true }); w.win.key.left = 100; w.pass(31);
  await a.refresh({ key: 'k', force: true }); assert.equal(a.status('k').left, 0); w.pass(31); const n = w.calls.length;
  await a.refresh({ key: 'k', force: true }); assert.equal(w.calls.length, n);
});
test('a refused call stops everything until Retry-After', async () => {
  let on = true; const w = world({ answer: () => on && { status: 429, headers: { 'Retry-After': 120 } } }), a = w.tab();
  assert.ok((await a.refresh({ key: 'k', force: true })).error instanceof GTLive.Limited); assert.equal(w.calls.length, 1);
  for (let i = 0; i < 5; i++) { w.pass(20); await w.tab().refresh({ key: 'k', force: true }); } assert.equal(w.calls.length, 1);
  on = false; w.pass(30); assert.equal((await a.refresh({ key: 'k', force: true })).error, null);
});
test('a bad key makes one call only', async () => {
  const w = world({ answer: (u, k) => k && { status: 401 } }), a = w.tab(), r = await a.refresh({ key: 'k' });
  assert.equal(r.error.status, 401); assert.equal(w.calls.length, 1);
});
