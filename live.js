// Loads data from the game's public API and keeps this browser inside its rate limits.
// Rules: https://wiki.galactictycoons.com/api/overview
//  - 500 points per 10 minutes with a key, 200 without. Every call has a cost.
//  - Calling while limited pushes the reset back, so a refused call is never retried by itself.
// The budget and the last answers live in localStorage, so reloads and other tabs share them.
(function (root) {
  const API = 'https://api.g2.galactictycoons.com';
  const LIMIT = { key: 500, anon: 200 }, WINDOW = 600e3;
  const COST = { market: 60, company: 7, bases: 20, warehouses: 8, plans: 6 };
  const PATH = { market: '/public/exchange/mat-details', company: '/public/company', bases: '/public/company/bases', warehouses: '/public/company/warehouses', plans: '/public/company/baseplans' };
  const FRESH = 600e3; // opening or reloading the page reuses data younger than this
  const GAP = 30e3; // shortest time between two refreshes
  // The ship builder's own names. The API only names the part each emitter is built from.
  const EMITTERS = { 1: 'Basic', 2: 'Advanced Short Range', 3: 'Advanced Efficient', 4: 'Advanced Long Range', 5: 'Superior Short Range', 6: 'Superior Efficient', 7: 'Superior Long Range' };
  const amt = l => (l || []).map(x => [x.id ?? x.i, x.am ?? x.a]);

  class Limited extends Error { constructor(until, message = 'Out of refreshes') { super(message); this.until = until; } }
  class Refused extends Error { constructor(status) { super(status === 401 ? 'The game refused this key' : 'This key cannot read company data. Create a limited key in the game'); this.status = status; } }

  function create({ store = localStorage, fetch = root.fetch.bind(root), now = Date.now, locks = root.navigator?.locks } = {}) {
    const memory = {}; // used when storage is full or blocked
    const read = k => { try { return JSON.parse(store.getItem(k)) ?? memory[k] ?? null; } catch { return memory[k] ?? null; } };
    const write = (k, v) => { memory[k] = v; try { store.setItem(k, JSON.stringify(v)); } catch { /* memory copy is enough */ } };
    const drop = k => { delete memory[k]; try { store.removeItem(k); } catch { /* nothing stored */ } };
    const who = key => (key ? 'key' : 'anon');

    // Points left, when they come back, and any wait the game asked for.
    function budget(key) {
      const t = now(), b = read('gt-rate')?.[who(key)] || {};
      const open = !(b.resetAt > t);
      return { left: open ? LIMIT[who(key)] : b.left, resetAt: open ? null : b.resetAt, blockedUntil: b.blockedUntil > t ? b.blockedUntil : null, last: b.last || 0 };
    }
    const save = (key, b) => write('gt-rate', { ...read('gt-rate'), [who(key)]: b });

    function status(key) {
      const b = budget(key), cost = key ? COST.market + COST.company + COST.bases + COST.warehouses : COST.market;
      const left = b.blockedUntil ? 0 : Math.max(0, Math.floor(b.left / cost));
      return { left, max: Math.floor(LIMIT[who(key)] / cost), cost, points: b.left, until: left ? null : Math.max(b.blockedUntil || 0, b.resetAt || 0) || null, waitUntil: b.last + GAP > now() ? b.last + GAP : null };
    }

    async function call(part, key) {
      const b = budget(key);
      if (b.blockedUntil) throw new Limited(b.blockedUntil);
      if (b.left < COST[part]) throw new Limited(b.resetAt || now() + WINDOW);
      // Spend the points before asking, so a lost answer still counts.
      const spent = { left: b.left - COST[part], resetAt: b.resetAt || now() + WINDOW, last: b.last };
      save(key, spent);
      const r = await fetch(API + PATH[part], key ? { headers: { Authorization: 'Bearer ' + key } } : {});
      const num = h => { const v = r.headers.get(h); return v == null || v === '' || !isFinite(v) ? null : +v; };
      const left = num('Rate-Remaining'), reset = num('Rate-Reset'), next = { ...spent, left: left ?? spent.left, resetAt: reset == null ? spent.resetAt : now() + reset * 1000 };
      if (r.status === 429) {
        next.blockedUntil = now() + (num('Retry-After') ?? reset ?? WINDOW / 1000) * 1000 + 1000; next.left = 0; next.resetAt = next.blockedUntil;
        save(key, next); throw new Limited(next.blockedUntil);
      }
      save(key, next);
      if (key && (r.status === 401 || r.status === 403)) throw new Refused(r.status);
      if (!r.ok) throw Error('The game API answered ' + r.status);
      return r.json();
    }

    const shape = m => ({ at: new Date(now()).toISOString(), mats: m.materials.map(x => ({ id: x.matId, c: x.currentPrice, a: x.avgPrice, o: x.orders.slice(0, 40).map(o => [o.unitPrice, o.qty, o.cId === 1 ? 1 : 0]), h: x.priceHistory.map(d => [d.date, d.avgPrice, d.qtySold, d.qtyRemaining]) })) });
    const cached = () => ({ market: read('gt-market'), company: read('gt-company') });
    const old = at => !at || now() - new Date(at).getTime() > FRESH;

    // Fetches what is missing or old, or everything when `force` is set. One tab at a time.
    async function refresh({ key = '', force = false } = {}) {
      const asked = now();
      const work = async () => {
        const have = cached(), b = budget(key), newer = at => at && new Date(at).getTime() >= asked; // another tab just did it
        const need = [];
        if (key && (force ? !newer(have.company?.at) : old(have.company?.at))) need.push('company', 'bases', 'warehouses');
        if (force ? !newer(have.market?.at) : old(have.market?.at)) need.push('market');
        if (!need.length) return { ...have, error: null };
        if (b.blockedUntil) return { ...have, error: new Limited(b.blockedUntil) };
        if (b.left < need.reduce((t, p) => t + COST[p], 0)) return { ...have, error: new Limited(b.resetAt || now() + WINDOW) };
        if (force && b.last + GAP > now()) return { ...have, error: new Limited(b.last + GAP, 'Please wait a moment') };
        save(key, { ...read('gt-rate')?.[who(key)], left: b.left, resetAt: b.resetAt, last: now() });
        let error = null;
        if (need.includes('company')) {
          try {
            const c = await call('company', key), was = have.company?.c?.id === c.id ? have.company : null, got = { c, plans: was?.plans || null, bases: was?.bases || null, warehouses: was?.warehouses || null };
            for (const p of ['bases', 'warehouses']) try { got[p] = await call(p, key); } catch (e) { error = e; if (e instanceof Limited) break; }
            write('gt-company', { ...got, at: new Date(now()).toISOString() });
          } catch (e) { error = e; if (e instanceof Refused && e.status === 401) drop('gt-company'); }
        }
        // A refused key is not used again for prices. The next load without it fetches them.
        if (need.includes('market') && !(error instanceof Limited) && error?.status !== 401) {
          try { write('gt-market', shape(await call('market', key))); } catch (e) { error = e; }
        }
        // Base plans saved in the game, only with points left over, so they never cost a refresh.
        const got = read('gt-company'), spare = budget(key).left % (COST.market + COST.company + COST.bases + COST.warehouses);
        if (need.includes('company') && !error && got && spare >= COST.plans) try { write('gt-company', { ...got, plans: await call('plans', key) }); } catch (e) { if (e instanceof Limited) error = e; }
        return { ...cached(), error };
      };
      return locks ? locks.request('gt-api', work) : work();
    }

    // Free, and the browser keeps it for up to a week, as the game's own cache header asks.
    async function gameData() {
      const r = await fetch(API + '/gamedata.json'); if (!r.ok) throw Error('The game API answered ' + r.status);
      const g = await r.json(), ly = g.galaxyConfig.pxToLY;
      return { materials: g.materials.map(x => ({ id: x.id, n: x.name, w: x.weight, ty: x.type })),
        recipes: g.recipes.map(r => ({ id: r.id, b: r.producedIn, ty: r.type, t: r.timeMinutes, tech: r.reqTech, in: amt(r.inputs), out: amt([r.output])[0] })),
        buildings: g.buildings.map(b => ({ id: b.id, n: b.name, cm: amt(b.constructionMaterials), wn: b.workersNeeded, wh: b.workersHousing, sp: b.specialization, tier: b.tier })),
        workers: g.workers.map(w => ({ ty: w.type, cons: w.consumables.map(c => [c.matId, c.amount, c.essential ? 1 : 0]) })),
        planets: g.systems.flatMap(s => (s.planets || []).map(p => ({ id: p.id, n: p.name, x: p.x / ly, y: p.y / ly, tier: p.tier, fert: p.fert, mats: (p.mats || []).map(a => [a.id, a.ab]) }))),
        emitters: g.shipEmitters.map(e => { const part = g.materials.find(q => q.id === e.cost)?.name || ''; return { ...e, name: EMITTERS[e.type] || part, part }; }), reactors: g.shipReactors };
    }
    return { refresh, status, gameData, cached, forget: () => drop('gt-company') };
  }
  root.GTLive = { create, Limited, Refused, COST, LIMIT, GAP, FRESH };
})(typeof window === 'undefined' ? globalThis : window);
