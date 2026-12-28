// Turns the company, bases and warehouses from the game API into advice. Money is in cents.
(function (root) {
  const avg = a => a.reduce((t, v) => t + v, 0) / a.length;
  const cond = x => { const c = x.cond ?? 1; return c > 2 ? c / 100 : c; }; // the API sends 0 to 1; accept percent too
  const plus = (m, id, v) => m.set(id, (m.get(id) || 0) + v), get = (m, id) => m.get(id) || 0;

  // One day at a base. works: [{t, level, eff, p}], p is what the building makes (null when idle).
  // rates: what the workers use a day. fleet: {perDay, plan(need)} or null when shipping is ignored.
  // When ships cannot carry everything, worker supplies go first, then ingredients share the rest
  // evenly. Goods that cannot leave are not made. What the base makes for itself is never shipped.
  function simulate(m, works, rates, fleet) {
    const K = fleet ? fleet.perDay : Infinity, wt = id => m.mat.get(id)?.w || 0;
    const full = works.map(w => (w.p ? w.p.units / w.p.r.out[1] * w.eff * w.level : 0)); // cycles a day with nothing missing
    let k = works.map(() => 1), fed = 1;
    const flows = k => { const made = new Map(), used = new Map(); works.forEach((w, j) => { if (!w.p) return; plus(made, w.p.r.out[0], full[j] * w.p.r.out[1] * k[j]); for (const [id, am] of w.p.r.in) plus(used, id, am * full[j] * k[j]); }); return { made, used }; };
    const demand = flows(k).used;
    const forWorkers = made => { const spare = new Map(made); let tons = 0; for (const [id, q] of rates) { const own = Math.min(q, get(made, id)); spare.set(id, get(made, id) - own); tons += (q - own) * wt(id); } return { spare, tons }; };
    for (let n = 0; n < 60; n++) {
      const { spare, tons } = forWorkers(flows(k).made); fed = tons > 0 ? Math.min(1, K / tons) : 1;
      let ask = 0; for (const [id, q] of demand) ask += Math.max(0, q - get(spare, id)) * wt(id);
      const f = ask > 0 ? Math.max(0, Math.min(1, (K - tons) / ask)) : 1;
      const next = works.map(w => (w.p ? fed * Math.min(1, ...w.p.r.in.map(([id]) => { const q = demand.get(id), own = get(spare, id); return (own + (wt(id) ? f : 1) * Math.max(0, q - own)) / q; })) : 1));
      const move = Math.max(0, ...next.map((v, j) => Math.abs(v - k[j]))); k = next; if (move < 1e-9) break;
    }
    // Goods leaving the base.
    const leaving = k => { const { made, used } = flows(k), { spare, tons } = forWorkers(made), out = new Map(), inn = new Map(); for (const [id, q] of made) out.set(id, Math.max(0, get(spare, id) - get(used, id))); for (const [id, q] of used) inn.set(id, Math.max(0, q - get(spare, id))); return { made, used, spare, out, inn, tons }; };
    let z = leaving(k), outT = 0; for (const [id, q] of z.out) outT += q * wt(id);
    const supplyK = k, fo = outT > K ? K / outT : 1;
    if (fo < 1) {
      // Every good keeps what the base itself uses, plus an even share of the space going out.
      const top = z;
      for (let n = 0; n < 60; n++) {
        const { used } = flows(k), next = works.map((w, j) => { if (!w.p) return 1; const id = w.p.r.out[0], M = get(top.made, id); return M > 0 ? supplyK[j] * Math.min(1, (M - get(top.spare, id) + get(used, id) + fo * get(top.out, id)) / M) : supplyK[j]; });
        const move = Math.max(...next.map((v, j) => Math.abs(v - k[j]))); k = next; if (move < 1e-9) break;
      }
      z = leaving(k); outT = 0; for (const [id, q] of z.out) outT += q * wt(id);
    }
    let ingT = 0; for (const [id, q] of z.inn) ingT += q * wt(id);
    const supT = Math.min(K, z.tons), inT = supT + ingT, trip = fleet ? fleet.plan(Math.min(K, Math.max(outT, inT))) : null, rate = trip && outT + inT > 0 ? trip.cost / (outT + inT) : 0;
    const own = works.map(w => m.supplyTons(w.t) * w.level), ownAll = own.reduce((a, b) => a + b, 0);
    const lines = works.map((w, j) => {
      const c = full[j] * k[j], sup = ownAll ? supT * own[j] / ownAll : 0, wages = m.wages(w.t) * w.level, p = w.p;
      const units = p ? c * p.r.out[1] : 0, sales = p ? units * m.price(p.r.out[0]) : 0;
      const inputs = p ? p.r.in.map(([id, am]) => ({ mat: m.mat.get(id), q: am * c, cost: am * c * m.price(id), tons: am * c * wt(id) * (get(z.used, id) ? get(z.inn, id) / get(z.used, id) : 0) })) : [];
      const outTons = p ? units * wt(p.r.out[0]) * (get(z.made, p.r.out[0]) ? get(z.out, p.r.out[0]) / get(z.made, p.r.out[0]) : 0) : 0, inTons = inputs.reduce((t, i) => t + i.tons, 0) + sup;
      const repair = p ? p.repair * w.eff * k[j] * w.level : 0, before = sales - inputs.reduce((t, i) => t + i.cost, 0) - wages - repair, shipOut = outTons * rate, shipIn = inTons * rate;
      return { p, units, sales, inputs, wages, repair, outTons, inTons, supTons: sup, shipOut, shipIn, before, profit: before - shipOut - shipIn, k: k[j] };
    });
    return { lines, profit: lines.reduce((t, l) => t + l.profit, 0), outT, inT, supT, inn: z.inn, out: z.out, made: z.made, wantSup: z.tons, K, rate, trip, fed, supplyLimit: Math.min(1, ...works.map((w, j) => (w.p ? supplyK[j] : 1))), outLimit: fo };
  }

  // What differs between two versions of a base, in money a day. Goods the base makes and uses itself cancel out.
  function change(m, a, b) {
    const goods = [];
    for (const [kind, sign] of [['out', 1], ['inn', -1]]) for (const id of new Set([...a[kind].keys(), ...b[kind].keys()])) {
      const q = get(b[kind], id) - get(a[kind], id); if (Math.abs(q) > 1e-6) goods.push({ mat: m.mat.get(id), kind, q, money: sign * q * m.price(id) });
    }
    const sum = f => b.lines.reduce((t, l) => t + f(l), 0) - a.lines.reduce((t, l) => t + f(l), 0);
    const repair = -sum(l => l.repair), shipping = -sum(l => l.shipOut + l.shipIn), profit = b.profit - a.profit;
    return { goods: goods.sort((x, y) => y.money - x.money), repair, shipping, supplies: profit - repair - shipping - goods.reduce((t, g) => t + g.money, 0), profit };
  }

  const NUM = ['units', 'sales', 'wages', 'repair', 'outTons', 'inTons', 'supTons', 'shipOut', 'shipIn', 'before', 'profit'];
  const total = list => { const o = { ...list[0], inputs: list[0].inputs.map(i => ({ ...i })) }; for (const l of list.slice(1)) { for (const f of NUM) o[f] += l[f]; l.inputs.forEach((i, n) => { for (const f of ['q', 'cost', 'tons']) o.inputs[n][f] += i[f]; }); } return o; };

  // Tonnes a base would move each day if ships were never short: worker supplies and ingredients
  // it doesn't make itself coming in, and finished goods it doesn't use going out.
  function cargo(m, works, rates) {
    const s = simulate(m, works, rates, null), items = new Map(), mat = id => m.mat.get(id) || { n: '#' + id, w: 0 };
    const add = (id, kind, q) => { if (!(q > 1e-9)) return; const x = items.get(id) || { mat: mat(id), workers: 0, ingredients: 0, tons: 0 }; x[kind] += q; x.tons += q * (mat(id).w || 0); items.set(id, x); };
    for (const [id, q] of rates) add(id, 'workers', q - get(s.made, id));
    for (const [id, q] of s.inn) add(id, 'ingredients', q);
    const byTons = (a, b) => b.tons - a.tons;
    return { inT: s.inT, supT: s.supT, ingT: s.inT - s.supT, outT: s.outT, busiest: Math.max(s.inT, s.outT), coming: [...items.values()].sort(byTons), leaving: [...s.out].filter(([, q]) => q > 1e-9).map(([id, q]) => ({ mat: mat(id), q, tons: q * (mat(id).w || 0) })).sort(byTons),
      idle: works.filter(w => !w.busy).length, unknown: works.filter(w => w.busy && !w.p).length, slow: works.some(w => w.p && w.eff < 0.995) };
  }

  // Production orders. The player can't choose which building makes what: a free building takes the first
  // order in its type's list, and that order moves to the back. So every order gets the same number of
  // batches, and its share of the buildings' time follows how long one batch takes.
  const batch = p => p.r.t / p.speed;
  const poolWorks = (pool, list) => { // list: one entry per order slot, repeats allowed
    if (!list.length) return [{ t: pool.t, level: pool.level, eff: pool.eff, p: null, busy: false, cond: pool.cond }];
    const time = list.reduce((t, p) => t + batch(p), 0), byGood = new Map(); for (const p of list) plus(byGood, p, batch(p) / time);
    return [...byGood].map(([p, share]) => ({ t: pool.t, level: pool.level * share, share, eff: pool.eff, p, busy: true, cond: pool.cond }));
  };
  const gcd = (a, b) => (b ? gcd(b, a % b) : a);
  // Every different mix of up to `slots` orders. Mixes with the same proportions count once.
  function allMixes(goods, slots) {
    const out = [], walk = (i, left, counts) => {
      if (i === goods.length) { if (left < slots && counts.reduce(gcd, 0) === 1) out.push(counts.flatMap((c, n) => Array(c).fill(goods[n]))); return; }
      for (let c = 0; c <= left; c++) walk(i + 1, left - c, [...counts, c]);
    };
    walk(0, slots, []); return out;
  }
  const mixCount = (goods, slots) => { let c = 1; for (let i = 1; i <= slots; i++) c = c * (goods + i) / i; return c; };

  // setup.start is the new company speed bonus, already part of setup.bonus. `later` is the cargo once it ends.
  // fleetFor(planet, share) gives the ships' capacity on a route, or null when shipping is not counted.
  // What each base has and does now.
  function read(game, market, setup, bases) {
    const type = new Map(game.buildings.map(b => [b.id, b])), planets = new Map(game.planets.map(p => [p.id, p]));
    return bases.map(b => {
      const planet = planets.get(b.planetId), m = GT.model(game, market, { ...setup, planet: b.planetId, lockTech: false, festive: true }), byRecipe = new Map(m.produce.map(p => [p.id, p])), wf = b.workforce;
      const staffed = i => { const need = wf?.workersNeeded?.[i] || 0; return (wf?.workersSatisfaction?.[i] ?? 1) * (need ? Math.min(1, (wf.workersCount?.[i] || 0) / need) : 1); };
      const works = [];
      for (const { building: x } of b.buildingSlots || []) {
        const t = x && type.get(x.type); if (!t?.wn?.some(Boolean)) continue; // housing, warehouse, headquarters
        const p = byRecipe.get(x.task?.rId) || null;
        works.push({ t, level: x.level, eff: avg(t.wn.map((n, i) => (n ? staffed(i) : null)).filter(v => v != null)) * Math.min(1, cond(x) + 0.2), p, busy: !!x.task, cond: cond(x), key: `${x.type}/${x.task?.rId || 0}` });
      }
      const rates = new Map(); for (const c of wf?.consumptionMaterials || []) plus(rates, c.matId, c.rate);
      const orders = new Map(), recipes = new Map(game.recipes.map(r => [r.id, r]));
      for (const o of b.productionOrders || []) { const r = recipes.get(o.rId); if (r && o.amt !== 0) orders.set(r.b, [...(orders.get(r.b) || []), byRecipe.get(o.rId) || null]); }
      const pools = new Map();
      for (const w of works) { const x = pools.get(w.t.id) || { t: w.t, raw: [] }; x.raw.push(w); pools.set(w.t.id, x); }
      for (const x of pools.values()) {
        x.level = x.raw.reduce((t, w) => t + w.level, 0); x.eff = x.raw.reduce((t, w) => t + w.level * w.eff, 0) / (x.level || 1); x.cond = Math.min(...x.raw.map(w => w.cond));
        const list = orders.get(x.t.id) || []; x.orders = list.length && list.every(Boolean) ? list : null;
        x.known = !!x.orders || (!list.length && x.raw.every(w => w.p || !w.busy)); x.works = x.orders ? poolWorks(x, x.orders).map(w => ({ ...w, key: `${x.t.id}/${w.p.id}` })) : x.raw;
      }
      return { b, planet, m, works: [...pools.values()].flatMap(x => x.works), rates, pools };
    });
  }
  function analyse(game, market, setup, bases, warehouses, fleetFor = () => null) {
    const mat = new Map(game.materials.map(m => [m.id, m]));
    const any = GT.model(game, market, setup), wh = new Map(warehouses.map(w => [w.id, w])), ready = read(game, market, setup, bases);
    // Ships are shared between bases by how much of their time each base asks for.
    const asks = ready.map(({ planet, m, works, rates }) => { const f = planet && fleetFor(planet, 1); if (!f || !isFinite(f.perDay)) return 0; const s = simulate(m, works, rates, { perDay: Infinity, plan: () => ({ cost: 0, ships: [] }) }); return Math.max(0.05, Math.max(s.outT, s.inT) / f.perDay); });
    const asked = asks.reduce((a, c) => a + c, 0) || 1;
    const out = ready.map(({ b, planet, m, works, rates, pools }, n) => {
      const fleet = planet ? fleetFor(planet, asks[n] / asked || 1) : null, now = simulate(m, works, rates, fleet), groups = new Map();
      works.forEach((w, j) => { const g = groups.get(w.key) || { type: w.t, now: w.p, busy: w.busy, known: !!w.p || !w.busy, at: [] }; g.at.push(j); groups.set(w.key, g); });
      const lines = [...groups.values()].map(g => {
        const mine = g.at.map(j => works[j]), sum = total(g.at.map(j => now.lines[j]));
        return { ...g, sum, share: mine[0].share ?? null, count: mine.length, levels: mine.reduce((t, w) => t + w.level, 0), eff: avg(mine.map(w => w.eff)), cond: Math.min(...mine.map(w => w.cond)), ship: avg(g.at.map(j => now.lines[j].k)), profit: sum.profit };
      }).sort((a, c) => c.profit / c.levels - a.profit / a.levels);

      // Best orders. Every try reworks the whole base, since ships and goods are shared.
      const slots = Math.max(1, Math.round(setup.slots || 4)), all = [...pools.values()];
      const base = lists => { const w = all.flatMap(x => (lists.has(x) ? poolWorks(x, lists.get(x)) : x.works)); return simulate(m, w, rates, fleet); };
      // A mix may not flood the market, unless the base already sells that much of the good.
      const sells = s => [...s.out].every(([id, q]) => { const p = m.produce.find(p => p.r.out[0] === id); return !(q > 1e-6) || !p || q <= Math.max(p.volume * GT.MARKET_SHARE, get(now.out, id)) + 1e-6; });
      const types = all.map(x => {
        const own = lines.filter(l => l.type.id === x.t.id), one = own.find(l => l.now), type1 = { x, type: x.t, count: x.raw.length, levels: x.level, eff: x.eff, cond: x.cond, known: x.known, orders: x.orders, lines: own, profit: own.reduce((t, l) => t + (l.known ? l.profit : 0), 0),
          productivity: one ? one.eff * one.now.speed / (setup.start || 1) / one.now.abundance : null, mixes: [], swaps: [], best: null };
        if (!x.known) return type1;
        const goods = m.produce.filter(p => p.b.id === x.t.id && !(p.tech > (setup.tech?.[p.b.sp] || 0)) && (setup.festive || p.mat.ty !== 15) && p.volume > 0), seen = new Map();
        const key = l => { const c = new Map(); l.forEach(p => plus(c, p.id, 1)); const d = [...c.values()].reduce(gcd, 0); return [...c].map(([id, n]) => id + ':' + n / d).sort().join(); };
        const score = list => { const k = key(list); if (!seen.has(k)) { const s = base(new Map([[x, list]])); seen.set(k, { list, s, gain: s.profit - now.profit, ok: sells(s) }); } return seen.get(k); };
        if (mixCount(goods.length, slots) <= 1500) allMixes(goods, slots).forEach(score);
        else { // too many to try them all: improve one slot at a time from several starts
          const starts = [...(x.orders ? [x.orders.slice(0, slots)] : []), ...goods.map(p => [p])].map(score).filter(r => r.ok).sort((a, c) => c.gain - a.gain).slice(0, 5);
          for (let r of starts) for (;;) { const l = r.list, near = goods.flatMap(p => [...(l.length < slots ? [[...l, p]] : []), ...l.map((_, i) => l.map((q, n) => (n === i ? p : q)))]).concat(l.length > 1 ? l.map((_, i) => l.filter((_, n) => n !== i)) : []); const top = near.map(score).filter(r => r.ok).sort((a, c) => c.gain - a.gain)[0]; if (!top || top.gain <= r.gain + 1e-6) break; r = top; }
        }
        type1.mixes = [...seen.values()].filter(r => r.ok).sort((a, c) => c.gain - a.gain || a.list.length - c.list.length);
        if (x.orders) {
          const l = x.orders, done = new Set();
          const tries = [...(l.length < slots ? goods.map(p => ({ from: null, to: p, list: [...l, p] })) : []), ...l.flatMap((q, i) => goods.filter(p => p !== q).map(p => ({ from: q, to: p, list: l.map((o, n) => (n === i ? p : o)) })))];
          for (const t of tries) { const id = `${t.from?.id}>${t.to.id}`; if (done.has(id)) continue; done.add(id); const r = score(t.list); if (r.ok) type1.swaps.push({ ...t, gain: r.gain, change: change(m, now, r.s), slowest: Math.min(...r.s.lines.filter(w => w.p).map(w => w.k)) }); }
          type1.swaps.sort((a, c) => c.gain - a.gain);
        }
        type1.best = type1.mixes[0]?.gain > 0 ? type1.mixes[0] : null;
        return type1;
      }).sort((a, c) => (c.best?.gain || 0) - (a.best?.gain || 0) || c.profit - a.profit);
      // Then all building types together, because one type's goods feed another.
      const lists = new Map(); let top = now;
      for (let pass = 0; pass < 4; pass++) {
        let moved = false;
        for (const t of types) for (const r of t.mixes.slice(0, 40)) { const next = new Map(lists).set(t.x, r.list), s = base(next); if (s.profit > top.profit + 1 && sells(s)) { top = s; lists.set(t.x, r.list); moved = true; } }
        if (!moved) break;
      }
      const plan = { gain: top.profit - now.profit, change: change(m, now, top), lists: types.filter(t => lists.has(t.x)).map(t => ({ type: t.type, from: t.orders, list: lists.get(t.x) })), slowest: Math.min(1, ...top.lines.filter(w => w.p).map(w => w.k)) };
      const use = new Map(rates); now.lines.forEach(l => { if (!l.p) return; for (const i of l.inputs) plus(use, i.mat.id, i.q); plus(use, l.p.r.out[0], -l.units); });
      const store = b.warehouse?.mats ? b.warehouse : wh.get(b.warehouseId), stock = new Map((store?.mats || []).map(x => [x.id, x.am]));
      const low = store ? [...use].filter(([, v]) => v > 1e-6).map(([id, v]) => ({ mat: mat.get(id) || { n: '#' + id }, perDay: v, stock: get(stock, id), days: get(stock, id) / v })).filter(x => x.days < 3).sort((a, c) => a.days - c.days) : [];
      return { id: b.id, name: b.name || planet?.n || 'Base', planet, planetId: b.planetId, free: (b.buildingSlots || []).filter(s => s.status === 1 && !s.building).length, lines, types, plan, low, share: asks[n] / asked || 1, stockKnown: !!store, day: now, need: cargo(m, works, rates), later: setup.start > 1 ? cargo(m, works.map(w => ({ ...w, eff: w.eff / setup.start })), rates) : null, ship: fleet, profit: lines.reduce((t, l) => t + (l.known ? l.profit : 0), 0), gain: plan.gain };
    });
    const all = new Map(), atEx = new Map();
    for (const w of warehouses) for (const x of w.mats || []) { plus(all, x.id, x.am); if (w.type === 3) plus(atEx, x.id, x.am); }
    const stock = [...all].map(([id, am]) => ({ mat: mat.get(id) || { n: '#' + id }, am, atEx: get(atEx, id), usual: any.usual(id), now: any.buyPrice(id) })).map(x => ({ ...x, value: x.am * (x.usual || 0) })).sort((a, b) => b.value - a.value);
    return { bases: out, stock, worth: stock.reduce((t, x) => t + x.value, 0) };
  }
  root.GTCompany = { analyse, read, change, simulate, cargo, poolWorks, allMixes };
})(typeof window === 'undefined' ? globalThis : window);
