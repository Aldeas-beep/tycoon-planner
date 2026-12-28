// What to build, upgrade or replace at a base, and whether a new base is worth it. Money is in cents.
// Building costs follow wiki.galactictycoons.com/mechanics/buildings and guide/second-base.
(function (root) {
  const plus = (m, id, v) => m.set(id, (m.get(id) || 0) + v), get = (m, id) => m.get(id) || 0, sum = a => a.reduce((t, v) => t + v, 0);
  const VEHICLE = 'Construction Vehicle', KIT = { 2: 'Pressure Sealant Kit', 3: 'Composite Shielding', 4: 'Nanoweave Shielding' };
  const BASE = [['Concrete', 250], ['Construction Kit', 30], [VEHICLE, 10], ['Prefab Kit', 30]], BURDEN = [1, 1.5, 2.5, 4];

  // Cost of going from level l to l + 1, as a multiple of the level 1 cost.
  const growth = l => (l <= 8 ? 0.1 * l + 1.07 ** l : 0.7 + 1.07 ** 7 + (l - 6) ** 1.03 - 0.95 * (l - 6));
  const hqGrowth = l => l ** 1.6 + 1 + (l > 5 ? (l - 5) ** 2.48 : 0);
  const HQ = [[10, [['Amenities', 5], ['Construction Kit', 4], ['Prefab Kit', 6]]], [15, [['Amenities', 4.6], ['Construction Kit', 3.2], ['Modern Prefab Kit', 2.7], ['Structural Elements', 0.9]]],
    [20, [['Structural Elements', 0.9], ['Advanced Amenities', 0.8], ['Advanced Construction Kit', 0.5], ['Advanced Prefab Kit', 0.95]]], [Infinity, [['Apex Structural Elements', 0.24], ['Advanced Amenities', 0.8], ['Advanced Construction Kit', 0.5], ['Apex Prefab Kit', 0.46]]]];

  function costs(game, price) {
    const byName = new Map(game.materials.map(m => [m.n, m.id])), named = l => l.map(([n, a]) => [byName.get(n), a]);
    const money = list => { let t = 0; for (const [id, a] of list) { const p = price(id); if (p == null) return null; t += p * a; } return t; };
    const memo = new Map();
    const step = (b, tier, l) => { // materials for level l to l + 1
      const list = [...b.cm]; if (tier >= 2) list.push([byName.get(KIT[tier]), 8 * b.tier]);
      return list.map(([id, a]) => [id, Math.ceil(a * growth(l) - 1e-9)]);
    };
    const level = (b, tier, l) => { const k = `${b.id}/${tier}/${l}`; if (!memo.has(k)) memo.set(k, money(step(b, tier, l))); return memo.get(k); };
    const worth = (b, tier, l) => { let t = 0; for (let i = 0; i < l; i++) t += level(b, tier, i) || 0; return t; };
    return { level, worth, clear: n => (price(byName.get(VEHICLE)) ?? NaN) * n,
      hq: l => money(named(HQ.find(([to]) => l + 1 <= to)[1]).map(([id, a]) => [id, Math.ceil(a * hqGrowth(l) - 1e-9)])),
      base: tier => money([...named(BASE), ...(tier >= 2 ? [[byName.get(KIT[tier]), 40]] : [])]) };
  }

  // `models(planetId, mul)` gives GT.model for a planet at a speed bonus. `fleetFor(planet, share, mul)` as in GTCompany.
  function create({ game, setup, models, fleetFor = () => null }) {
    const types = new Map(game.buildings.map(b => [b.id, b])), recipes = new Map(game.recipes.map(r => [r.id, r])), planets = new Map(game.planets.map(p => [p.id, p]));
    const slots = Math.max(1, Math.round(setup.slots || 4)), START = setup.start || 1, price = models(0, 1).buyPrice, cost = costs(game, price);
    const homesFor = i => game.buildings.filter(b => b.wh?.[i] > 0 && !b.wn?.some(Boolean));
    const ctxs = new Map(), fleets = new Map();
    const ctx = (planetId, mul) => {
      const k = planetId + '/' + mul; if (!ctxs.has(k)) { const m = models(planetId, mul), can = p => !(p.tech > (setup.tech?.[p.b.sp] || 0)) && (setup.festive || p.mat.ty !== 15) && p.volume > 0;
        ctxs.set(k, { m, by: new Map(m.produce.map(p => [p.id, p])), goods: m.produce.filter(can) }); }
      return ctxs.get(k);
    };
    const fleet = (planetId, share, mul) => { const k = `${planetId}/${share.toFixed(4)}/${mul}`; if (!fleets.has(k)) { const p = planets.get(planetId); fleets.set(k, p ? fleetFor(p, share, mul) : null); } return fleets.get(k); };
    const cons = game.workers.map(w => w.cons), clone = S => ({ ...S, kinds: new Map([...S.kinds].map(([id, k]) => [id, { ...k, at: k.at.map(a => ({ ...a })) }])), homes: S.homes.map(h => ({ ...h })) });

    const need = S => { const N = [0, 0, 0, 0]; for (const k of S.kinds.values()) { const l = sum(k.at.map(a => a.l)); (k.t.wn || []).forEach((n, i) => (N[i] += n * l)); } return N; };
    const room = S => { const H = [0, 0, 0, 0]; for (const h of S.homes) h.t.wh.forEach((n, i) => (H[i] += n * h.l * S.homeSize)); return H.map((h, i) => h + S.extraRoom[i]); };
    const burden = S => { const N = need(S), H = room(S); return sum(N.map((n, i) => Math.min(n, H[i]) * BURDEN[i])); };

    // A day at a base in state S. Sharing ships, staffing, housing and own use are all counted.
    function run(S, mul = 1, share = S.share) {
      const { m, by } = ctx(S.planetId, mul), N = need(S), H = room(S), full = N.map((n, i) => (n ? S.staff[i] * Math.min(1, H[i] / n) : S.staff[i])), works = [];
      for (const k of S.kinds.values()) {
        const wn = k.t.wn || [], used = wn.map((n, i) => (n ? full[i] : null)).filter(v => v != null), level = sum(k.at.map(a => a.l)), eff = (used.length ? sum(used) / used.length : 1) * k.cond;
        works.push(...GTCompany.poolWorks({ t: k.t, level, eff, cond: 1 }, k.orders.map(id => by.get(id)).filter(Boolean)));
      }
      const rates = new Map(S.rates); N.forEach((n, i) => { const d = (Math.min(n, H[i]) - S.workers[i]) * S.overhead / 1000; if (Math.abs(d) > 1e-12) for (const [id, am] of cons[i] || []) plus(rates, id, Math.max(-get(rates, id), am * d)); });
      const s = GTCompany.simulate(m, works, rates, fleet(S.planetId, share, mul));
      return s;
    }
    const wageBill = S => { const { m } = ctx(S.planetId, 1); return sum([...S.kinds.values()].map(k => m.wages(k.t) * sum(k.at.map(a => a.l)))); };
    // Bigger companies pay more for worker supplies: 1% for every 1,000 burden above 2,000.
    const overhead = states => { const B = sum(states.map(burden)); return sum(states.map(wageBill)) * Math.max(0, B - 2000) / 1e5; };
    const profit = (S, mul = 1) => run(S, mul).profit - overhead([S, ...(S.others || [])]);

    const sells = (S, s) => { const { goods } = ctx(S.planetId, 1); return [...s.out].every(([id, q]) => { if (!(q > 1e-6)) return true; const p = goods.find(p => p.r.out[0] === id); return !p || q <= Math.max(p.volume * GT.MARKET_SHARE, get(S.already, id)) + 1e-6; }); };
    const goodsOf = (S, t) => ctx(S.planetId, 1).goods.filter(p => p.b.id === t.id);

    // The same proportions with the fewest orders.
    const simplest = list => { const c = new Map(); for (const id of list) plus(c, id, 1); const d = [...c.values()].reduce((a, b) => { while (b) [a, b] = [b, a % b]; return a; }, 0) || 1; return [...c].flatMap(([id, n]) => Array(n / d).fill(id)); };
    // Best orders for one building type, improving one slot at a time.
    function tune(S, id, quick = false) {
      const k = S.kinds.get(id), goods = goodsOf(S, k.t).map(p => p.id); if (k.fixed || !goods.length) return profit(S);
      const score = list => { k.orders = list; const s = run(S); return sells(S, s) ? s.profit : -Infinity; };
      let best = { list: k.orders, v: score(k.orders) };
      if (!best.list.length || !isFinite(best.v)) { best = { list: [], v: score([]) }; for (const g of goods) { const v = score([g]); if (v > best.v) best = { list: [g], v }; } }
      for (let n = 0; n < (quick ? 0 : 8); n++) {
        const l = best.list, near = goods.flatMap(g => [...(l.length < slots ? [[...l, g]] : []), ...l.map((x, i) => (x === g ? null : l.map((y, j) => (j === i ? g : y)))).filter(Boolean)]).concat(l.length > 1 ? l.map((_, i) => l.filter((_, j) => j !== i)) : []);
        let top = best; for (const list of near) { const v = score(list); if (v > top.v + 1) top = { list, v }; } if (top === best) break; best = top;
      }
      k.orders = simplest(best.list); return profit(S);
    }
    function tuneAll(S) { for (let n = 0, last = -Infinity; n < 3; n++) { let v = last; for (const id of S.kinds.keys()) v = tune(S, id); if (!(v > last + 1)) break; last = v; } return S; }

    // A plot for a new building: an empty one, or one that must be cleared first. Null when the base is full.
    const plot = S => { if (S.open > 0) { S.open--; return 0; } if (S.debris > 0) { S.debris--; return cost.clear(S.cleared++ + 1); } return null; };
    const lowest = at => at.reduce((a, b, i) => (b.l < at[a].l ? i : a), 0);
    // Adds one level the cheaper way: a new building, or an upgrade of the lowest one.
    function addLevel(S, t, isHome) {
      const list = isHome ? S.homes.filter(h => h.t === t) : S.kinds.get(t.id)?.at || [], tier = S.tier;
      const T = clone(S), at = plot(T), fresh = at == null || Number.isNaN(at) ? Infinity : (cost.level(t, tier, 0) ?? Infinity) + at, i = list.length ? lowest(list) : -1, up = i < 0 ? Infinity : cost.level(t, tier, list[i].l) ?? Infinity;
      if (!isFinite(Math.min(fresh, up))) return null;
      if (fresh <= up) { const clear = S.open <= 0; plot(S); if (isHome) S.homes.push({ t, l: 1 }); else { const k = S.kinds.get(t.id) || { t, at: [], cond: 1, orders: [] }; k.at.push({ l: 1, c: 1 }); S.kinds.set(t.id, k); } return { cost: fresh, t, from: 0, clear, home: isHome }; }
      const from = list[i].l; list[i].l++; return { cost: up, t, from, home: isHome };
    }
    // Homes until every worker type is at least as well housed as before.
    function house(S, was) {
      const done = [];
      for (let i = 0; i < 4; i++) for (let n = 0; n < 200; n++) {
        const N = need(S)[i], H = room(S)[i]; if (!N || H / N >= Math.min(1, was[i]) - 1e-9) break;
        let best = null; for (const t of homesFor(i)) { const T = clone(S), a = addLevel(T, t, true); if (a && (!best || a.cost / t.wh[i] < best.a.cost / best.t.wh[i])) best = { a, t, T }; }
        if (!best) return null; Object.assign(S, best.T); done.push(best.a);
      }
      return done;
    }
    const housed = S => { const N = need(S), H = room(S); return N.map((n, i) => (n ? H[i] / n : 1)); };

    // Every single thing worth considering at a base. `quick` keeps new types to one good.
    function moves(S, picks, swaps = false) {
      const was = housed(S), before = profit(S), out = [], add = (T, m) => { if (!T || !(m.cost != null) || Number.isNaN(m.cost)) return; m.gain = profit(T) - before; m.S = T; m.pay = m.cost <= 0 ? 0 : m.gain > 0 ? m.cost / m.gain : Infinity; out.push(m); };
      const finish = (T, m, id) => { const h = house(T, was); if (!h) return; if (id != null) tune(T, id); add(T, { ...m, homes: h, cost: m.cost + sum(h.map(x => x.cost)) }); };
      const newKind = (T, t, l = 1) => { const k = T.kinds.get(t.id) || { t, at: [], cond: 1, orders: [] }; k.at.push({ l, c: 1 }); T.kinds.set(t.id, k); };
      for (const k of S.kinds.values()) { if (k.fixed || !k.orders.length) continue; const T = clone(S), at = T.kinds.get(k.t.id).at, i = lowest(at), from = at[i].l; at[i].l++; finish(T, { kind: 'upgrade', t: k.t, from, cost: cost.level(k.t, S.tier, from) }, k.t.id); }
      const fresh = picks.filter(t => goodsOf(S, t).length);
      for (const t of fresh) { const T = clone(S), clear = T.open <= 0, at = plot(T); if (at == null) break; newKind(T, t); finish(T, { kind: 'build', t, clear, cost: cost.level(t, S.tier, 0) + at }, t.id); }
      for (let i = 0; i < 4; i++) if (was[i] < 0.999) for (const t of homesFor(i)) { const T = clone(S), a = addLevel(T, t, true); if (a) add(T, { ...a, kind: 'home', homes: [] }); }
      // Replace the lowest building of a type with another at the same level. Scrapping gives back materials in
      // step with its condition. Research buildings stay, because their data has uses the profit doesn't show.
      if (!swaps) return out;
      const good = out.filter(m => m.kind === 'build' && m.gain > 0).sort((a, b) => b.gain - a.gain).slice(0, 5).map(m => m.t), pool = good.length ? good : fresh.slice(0, 7);
      for (const k of S.kinds.values()) { if (k.fixed || k.t.sp === 10) continue; const i = lowest(k.at), { l, c } = k.at[i], refund = cost.worth(k.t, S.tier, l) * c;
        for (const t of [null, ...pool]) { if (t === k.t) continue; const T = clone(S), o = T.kinds.get(k.t.id); o.at.splice(i, 1); if (!o.at.length) T.kinds.delete(k.t.id); if (t) newKind(T, t, l); else T.open++;
          finish(T, { kind: t ? 'replace' : 'scrap', t: t || k.t, old: k.t, oldLevel: l, refund, cost: (t ? cost.worth(t, S.tier, l) : 0) - refund }, t?.id); } }
      return out;
    }
    // Building types worth trying on a planet, by what one level 1 building could earn there.
    function picks(planetId, share, n = 12) {
      const { m, goods } = ctx(planetId, 1), f = fleet(planetId, share, 1), rate = f && isFinite(f.perDay) && f.perDay > 0 ? f.plan(Math.min(100, f.perDay)).cost / Math.min(100, f.perDay) / 2 : 0, wt = id => m.mat.get(id)?.w || 0, best = new Map();
      for (const p of goods) { const tons = p.tons + sum(p.r.in.map(([id, a]) => a * wt(id))) * p.units / p.r.out[1]; const v = Math.max(p.profit - tons * rate, (p.profit - 0.3 * tons * rate) * 0.7); if (!(best.get(p.b)?.v > v)) best.set(p.b, { v, p }); }
      return [...best].sort((a, b) => b[1].v - a[1].v).slice(0, n).map(([t, x]) => ({ t, ...x }));
    }

    // Best next steps in order. Each step is measured with the ones before it done.
    function grow(S, { budget = Infinity, steps = 8, longest = Infinity, first = [] } = {}) {
      const list = []; let spent = 0, top = clone(S); const types = [...new Set([...first, ...picks(S.planetId, S.share).map(x => x.t)])];
      for (let n = 0; n < steps; n++) {
        const all = moves(top, types).filter(m => m.gain > 100 && m.pay <= longest && spent + m.cost <= budget).sort((a, b) => a.pay - b.pay || b.gain - a.gain); if (!all.length) break;
        const best = all[0], v0 = profit(top); if (best.t && best.S.kinds.has(best.t.id)) { tune(best.S, best.t.id); best.gain = profit(best.S) - v0; best.pay = best.cost > 0 ? best.cost / best.gain : 0; }
        best.list = best.S.kinds.get(best.t.id)?.orders || []; best.was = top; list.push(best); spent += best.cost; top = best.S;
      }
      return { list, S: top, cost: spent };
    }
    // Days to earn a cost back, with today's bonus running out on its dates.
    function payback(costNow, gainAt, now = Date.now()) {
      if (costNow <= 0) return 0; const phases = setup.phases?.(now) || []; let left = costNow;
      for (const { mul, days } of phases) { const g = gainAt(mul); if (g * days >= left) return sum(phases.slice(0, phases.findIndex(p => p.mul === mul)).map(p => p.days)) + left / g; left -= g * days; }
      const g = gainAt(1); return g > 0 ? sum(phases.map(p => p.days)) + left / g : Infinity;
    }

    // ---- States ----
    function fromBase(b, x, share, others) {
      const pools = x.pools, wf = b.workforce || {}, tier = x.planet?.tier || 1, homes = [], kinds = new Map(); let hq = 0;
      for (const { building: q } of b.buildingSlots || []) { const t = q && types.get(q.type); if (!t) continue; if (t.id === 9) hq = q.level; if (t.wh?.some(Boolean) && !t.wn?.some(Boolean)) homes.push({ t, l: q.level }); }
      const four = a => [0, 1, 2, 3].map(i => a?.[i] || 0), N0 = four(wf.workersNeeded), seen = [0, 0, 0, 0]; for (const h of homes) h.t.wh.forEach((n, i) => (seen[i] += n * h.l));
      const H0 = wf.workersHousing ? four(wf.workersHousing) : seen, ratio = sum(seen) ? sum(H0) / sum(seen) : 1, homeSize = ratio >= 0.9 && ratio <= 1.3 ? ratio : 1;
      const S = { planetId: b.planetId, tier, kinds, homes, homeSize, extraRoom: H0.map((h, i) => Math.max(0, h - seen[i] * homeSize)), share, others, hq,
        open: (b.buildingSlots || []).filter(s => s.status === 1 && !s.building).length, debris: (b.buildingSlots || []).filter(s => s.status === 3).length, rates: x.rates, already: new Map() };
      S.staff = N0.map((n, i) => (n ? Math.min(1, (wf.workersCount?.[i] || 0) / Math.max(1, Math.min(n, H0[i]))) : 1) * (wf.workersSatisfaction?.[i] || 1));
      for (const p of pools.values()) {
        const used = p.t.wn.map((n, i) => (n ? S.staff[i] * (N0[i] ? Math.min(1, H0[i] / N0[i]) : 1) : null)).filter(v => v != null), orders = p.orders ? p.orders.map(o => o.id) : [...new Set(p.raw.filter(w => w.p).map(w => w.p.id))];
        kinds.set(p.t.id, { t: p.t, at: p.raw.map(w => ({ l: w.level, c: w.cond })), cond: Math.min(1, p.eff / (sum(used) / (used.length || 1) || 1)), orders: orders.slice(0, Math.max(slots, orders.length)), fixed: !p.known });
      }
      const N = need(S); S.workers = N.map((n, i) => Math.min(n, room(S)[i]));
      let want = 0, is = 0; S.workers.forEach((w, i) => { for (const [id, a] of cons[i] || []) { want += w * a / 1000; } }); for (const q of x.rates.values()) is += q;
      S.overhead = want && is ? Math.min(1.6, Math.max(0.5, is / want)) : 1;
      // 25 plots at first. A first base starts with 10 plots to clear, later ones with 15.
      const total = (b.exp || 0) === 0 ? (hq || (b.buildingSlots || []).length === 25 && S.debris <= 10 ? 10 : 15) : 15 + (b.exp > 1 ? 25 : 15); S.cleared = Math.max(0, total - S.debris);
      return S;
    }
    const empty = (planetId, share, S1) => ({ planetId, tier: planets.get(planetId)?.tier || 1, kinds: new Map(), homes: [], homeSize: S1?.homeSize || 1, extraRoom: [0, 0, 0, 0], share, others: S1 ? [S1, ...(S1.others || [])] : [], open: 5, debris: 15, cleared: 0, rates: new Map(), workers: [0, 0, 0, 0], staff: [1, 1, 1, 1], overhead: S1?.overhead || 1, already: new Map() });

    // ---- A new base ----
    // Works out buildings for a list of goods and daily amounts, making ingredients on the spot where the planet allows.
    function buildFor(planetId, wants, S1, { chain = true, mul = 1, share = 0.2 } = {}) {
      const { by, goods } = ctx(planetId, mul), S = empty(planetId, share, S1), total = new Map(), bought = new Map(), pickOf = new Map();
      const best = id => { if (!pickOf.has(id)) pickOf.set(id, goods.filter(p => p.r.out[0] === id).sort((a, b) => b.profit - a.profit)[0] || null); return pickOf.get(id); };
      const want = (id, q, asked, depth = 0) => { const p = (asked || chain) && depth < 6 ? best(id) : null; if (!p) { plus(bought, id, q); return; } plus(total, p.id, q); for (const [i, a] of p.r.in) want(i, a * q / p.r.out[1], false, depth + 1); };
      for (const [id, q] of wants) if (q > 0) want(id, q, true);
      const missing = [...wants].filter(([id, q]) => q > 0 && !best(id)).map(([id]) => id), byType = new Map(); for (const [id, q] of total) { const p = by.get(id); byType.set(p.b, [...(byType.get(p.b) || []), { p, q }]); }
      let spent = 0; const steps = [];
      for (const [t, list] of byType) {
        // The order mix that needs the fewest levels to cover every good.
        const mixes = list.length > slots ? [list.map(x => x.p)] : GTCompany.allMixes(list.map(x => x.p), slots).filter(l => list.every(x => l.includes(x.p)));
        const levels = l => { const time = sum(l.map(p => p.r.t / p.speed)); return Math.max(...list.map(({ p, q }) => q / p.units / (l.filter(y => y === p).length * p.r.t / p.speed / time))); };
        const mix = mixes.map(l => ({ l, n: levels(l) })).sort((a, b) => a.n - b.n)[0], n = Math.max(1, Math.ceil(mix.n - 0.02));
        for (let i = 0; i < n; i++) { const a = addLevel(S, t, false); if (!a) return null; spent += a.cost; steps.push(a); }
        S.kinds.get(t.id).orders = mix.l.map(p => p.id);
      }
      const h = house(S, [1, 1, 1, 1]); if (!h) return null; spent += sum(h.map(x => x.cost));
      return { S, cost: spent, missing, bought, total, wants, chain };
    }
    // From a plan saved in the game: [{type, level}], or the live slot list.
    function fromPlan(planetId, slotsList, S1, share = 0.2) {
      const S = empty(planetId, share, S1); let spent = 0;
      for (const { t, l } of slotsList) { const at = plot(S); spent += (at ?? 0) + cost.worth(t, S.tier, l); if (t.wh?.some(Boolean) && !t.wn?.some(Boolean)) S.homes.push({ t, l }); else if (t.wn?.some(Boolean)) { const k = S.kinds.get(t.id) || { t, at: [], cond: 1, orders: [] }; k.at.push({ l, c: 1 }); S.kinds.set(t.id, k); } }
      return { S, cost: spent, missing: [], bought: new Map() };
    }
    // Whole company with and without the new base. Ships are split whichever way earns most.
    const SHARES = [0.02, 0.05, 0.1, 0.2, 0.35, 0.5];
    function together(olds, S2, mul = 1) {
      const alone = sum(olds.map(S => run(S, mul).profit)) - overhead(olds), noFleet = !fleet(S2.planetId, 1, mul); let best = null;
      for (const x of noFleet ? [0] : SHARES) {
        const one = olds.map(S => run(S, mul, S.share * (1 - x))), two = run(S2, mul, x || 1), v = sum(one.map(s => s.profit)) + two.profit - overhead([...olds, S2]);
        if (!best || v > best.v) best = { v, x, own: two.profit, loss: sum(one.map(s => s.profit)) - sum(olds.map(S => run(S, mul).profit)), day: two, gain: v - alone };
      }
      return best;
    }
    const setupCost = (planetId, hq, permits) => { const tier = planets.get(planetId)?.tier || 1, base = cost.base(tier), up = permits > 0 ? 0 : cost.hq(hq || 1); return { base, hq: up, total: (base ?? NaN) + (up ?? NaN) }; };

    // What a base takes in each day: worker supplies and ingredients it doesn't make.
    const uses = (S, mul = 1) => { const s = run(S, mul), o = new Map(S.rates); for (const [id, q] of s.inn) plus(o, id, q); return new Map([...o].filter(([, q]) => q > 1e-6)); };

    // Planets ranked without building a full model of each. Extraction and farming grow with abundance.
    const centre = game.planets.find(p => p.tier === 0), far = p => (centre ? Math.hypot(p.x - centre.x, p.y - centre.y) : 0);
    const rateOn = (r, p) => (r.ty === 2 ? 1 : (r.ty === 1 ? p.mats.find(a => a[0] === r.out[0])?.[1] || 0 : p.fert || 0) / 100);
    const near = (within, taken) => game.planets.filter(p => p.tier > 0 && !taken.has(p.id) && far(p) <= within);
    const kitCost = tier => (tier > 1 ? cost.base(tier) - cost.base(1) : 0);
    function forGoods(ids, within, taken, n = 6) { // planets where every one of these recipes runs, fewest levels first
      const list = ids.map(({ id, q }) => ({ r: recipes.get(id), q })).filter(x => x.r.ty !== 2);
      return near(within, taken).map(p => ({ p, v: sum(list.map(({ r, q }) => { const a = rateOn(r, p); return a > 0 ? q * r.t / r.out[1] / a : Infinity; })) * (1 + 0.6 * (p.tier - 1)) * (1 + far(p) / 100) })).filter(x => isFinite(x.v)).sort((a, b) => a.v - b.v).slice(0, n).map(x => x.p);
    }
    function forProfit(within, taken, n = 6) {
      const { goods } = ctx(0, 1), memo = new Map(), ship = p => { const d = Math.round(far(p)); if (!memo.has(d)) { const f = fleetFor(p, 1, 1); memo.set(d, f && f.perDay > 0 && isFinite(f.perDay) ? f.plan(Math.min(100, f.perDay)).cost / Math.min(100, f.perDay) / 2 : 0); } return memo.get(d); };
      const m = ctx(0, 1).m, wt = id => m.mat.get(id)?.w || 0, info = goods.map(p => ({ p, tons: p.tons + sum(p.r.in.map(([i, a]) => a * wt(i))) * p.units / p.r.out[1] }));
      return near(within, taken).map(p => { const c = ship(p), by = new Map(); for (const { p: q, tons } of info) { const a = rateOn(q.r, p) / q.abundance; if (!a) continue; const v = (q.revenue - q.supplies - tons * c) * a - q.wages - q.repair; if (!(by.get(q.b) > v)) by.set(q.b, v); }
        return { p, v: sum([...by.values()].sort((a, b) => b - a).slice(0, 4)) * 2 - kitCost(p.tier) / 10 }; }).sort((a, b) => b.v - a.v).slice(0, n).map(x => x.p);
    }

    const shipCost = day => day.trip?.cost || 0;
    // The planned base against other uses of the same money. olds: the bases that exist, in state form.
    function compare(olds, planned, { hq = 1, permits = 0, within = 20 } = {}) {
      const taken = new Set(olds.map(S => S.planetId)), rows = [], pay = (c, f) => payback(c, f), S1 = olds[0];
      const add = (key, S, c, extra = {}) => { if (!S || !(c >= 0)) return null; const r = together(olds, S), row = { key, S, cost: c, gain: r.gain, own: r.own, ship: shipCost(r.day), loss: r.loss, share: r.x, day: r.day, now: together(olds, S, START).gain, pay: pay(c, mul => together(olds, S, mul).gain), planet: planets.get(S.planetId), far: far(planets.get(S.planetId)), ...extra }; rows.push(row); return row; };
      const set = id => setupCost(id, hq, permits), main = planned && add('plan', planned.S, planned.cost + set(planned.S.planetId).total, { setup: set(planned.S.planetId), built: planned.cost, planned });
      const budget = main ? main.cost : 5e7;
      // Grows a base from nothing with the money left after founding it.
      const fresh = id => { const left = budget - set(id).total; if (!(left > 0)) return null; let best = null; for (const share of [0.1, 0.35]) { const g = grow(empty(id, share, S1), { budget: left, steps: 14 }); if (!g.list.length) continue; const t = together(olds, g.S); if (!best || t.gain > best.t.gain) best = { g, t, id }; } return best; };
      const put = (key, b) => b && add(key, b.g.S, b.g.cost + set(b.id).total, { setup: set(b.id), built: b.g.cost });
      if (planned) put('same planet', fresh(planned.S.planetId));
      if (planned?.wants) {
        const { by } = ctx(planned.S.planetId, 1), ids = [...planned.total].map(([id, q]) => ({ id: by.get(id).id, q })); let best = null;
        for (const p of forGoods(ids, within, new Set([...taken, planned.S.planetId]))) { const b = buildFor(p.id, planned.wants, S1, { chain: planned.chain }); if (!b || b.missing.length) continue; const c = b.cost + set(p.id).total, g = together(olds, b.S).gain, v = g - c / 60; if (!best || v > best.v) best = { v, b, c, p }; }
        if (best) add('same goods', best.b.S, best.c, { setup: set(best.p.id), built: best.b.cost });
      }
      // Twice the size, selling what the other bases don't use.
      if (planned?.wants) { const b = buildFor(planned.S.planetId, new Map([...planned.wants].map(([id, q]) => [id, q * 2])), S1, { chain: planned.chain }); if (b) add('more', b.S, b.cost + set(planned.S.planetId).total, { setup: set(planned.S.planetId), built: b.cost }); }
      // The goods that don't depend on a planet, made at the first base from bought ingredients.
      if (planned?.wants && S1) {
        const by = ctx(planned.S.planetId, 1).by, ids = [...planned.wants].filter(([id, q]) => q > 0 && [...planned.total.keys()].some(k => { const p = by.get(k); return p.r.out[0] === id && p.r.ty === 2; })), b = ids.length ? buildFor(S1.planetId, new Map(ids), S1, { chain: false }) : null;
        if (b) { const T = clone(S1), was = housed(S1); let c = 0, ok = true; for (const k of b.S.kinds.values()) { const old = T.kinds.get(k.t.id); for (let i = sum(k.at.map(a => a.l)); i > 0 && ok; i--) { const a = addLevel(T, k.t, false); if (a) c += a.cost; else ok = false; } if (ok) { const x = T.kinds.get(k.t.id); if (old) tune(T, k.t.id); else x.orders = k.orders; } }
          const h = ok && house(T, was); if (h) { c += sum(h.map(x => x.cost)); rows.push({ key: 'at home', S: T, was: S1, goods: ids.map(([id]) => id), cost: c, gain: profit(T) - profit(S1), now: profit(T, START) - profit(S1, START), pay: pay(c, mul => profit(T, mul) - profit(S1, mul)), planet: planets.get(S1.planetId) }); } }
      }
      const found = []; for (const p of forProfit(within, taken, 8)) { const b = fresh(p.id); if (b) found.push(b); }
      found.sort((a, b) => b.t.gain - a.t.gain); put('best base', found[0]);
      const tops = found.slice(0, 5).map(b => ({ planet: planets.get(b.id), far: far(planets.get(b.id)), cost: b.g.cost + set(b.id).total, gain: b.t.gain, ship: shipCost(b.t.day), loss: b.t.loss, S: b.g.S }));
      for (const S of olds) { const g = grow(S, { budget, steps: 20 }), gain = profit(g.S) - profit(S); rows.push({ key: 'old base', S: g.S, was: S, list: g.list, cost: g.cost, gain, now: profit(g.S, START) - profit(S, START), pay: pay(g.cost, mul => profit(g.S, mul) - profit(S, mul)), planet: planets.get(S.planetId) }); }
      return { rows, tops, main, budget };
    }
    return { uses, compare, far, ctx, run, profit, tune, tuneAll, moves, picks, grow, payback, fromBase, empty, buildFor, fromPlan, together, setupCost, need, room, cost, clone, START, addLevel, house, housed, overhead, planets, types, recipes };
  }
  root.GTPlots = { create, growth, hqGrowth };
})(typeof window === 'undefined' ? globalThis : window);
