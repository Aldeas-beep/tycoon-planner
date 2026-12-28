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

  // setup.start is the new company speed bonus, already part of setup.bonus. `later` is the cargo once it ends.
  // fleetFor(planet, share) gives the ships' capacity on a route, or null when shipping is not counted.
  function analyse(game, market, setup, bases, warehouses, fleetFor = () => null) {
    const type = new Map(game.buildings.map(b => [b.id, b])), mat = new Map(game.materials.map(m => [m.id, m])), planets = new Map(game.planets.map(p => [p.id, p]));
    const any = GT.model(game, market, setup), wh = new Map(warehouses.map(w => [w.id, w]));
    const ready = bases.map(b => {
      const planet = planets.get(b.planetId), m = GT.model(game, market, { ...setup, planet: b.planetId, lockTech: false, festive: true }), byRecipe = new Map(m.produce.map(p => [p.id, p])), wf = b.workforce;
      const staffed = i => { const need = wf?.workersNeeded?.[i] || 0; return (wf?.workersSatisfaction?.[i] ?? 1) * (need ? Math.min(1, (wf.workersCount?.[i] || 0) / need) : 1); };
      const works = [];
      for (const { building: x } of b.buildingSlots || []) {
        const t = x && type.get(x.type); if (!t?.wn?.some(Boolean)) continue; // housing, warehouse, headquarters
        const p = byRecipe.get(x.task?.rId) || null;
        works.push({ t, level: x.level, eff: avg(t.wn.map((n, i) => (n ? staffed(i) : null)).filter(v => v != null)) * Math.min(1, cond(x) + 0.2), p, busy: !!x.task, cond: cond(x), key: `${x.type}/${x.task?.rId || 0}` });
      }
      const rates = new Map(); for (const c of wf?.consumptionMaterials || []) plus(rates, c.matId, c.rate);
      return { b, planet, m, works, rates };
    });
    // Ships are shared between bases by how much of their time each base asks for.
    const asks = ready.map(({ planet, m, works, rates }) => { const f = planet && fleetFor(planet, 1); if (!f || !isFinite(f.perDay)) return 0; const s = simulate(m, works, rates, { perDay: Infinity, plan: () => ({ cost: 0, ships: [] }) }); return Math.max(0.05, Math.max(s.outT, s.inT) / f.perDay); });
    const asked = asks.reduce((a, c) => a + c, 0) || 1;
    const out = ready.map(({ b, planet, m, works, rates }, n) => {
      const fleet = planet ? fleetFor(planet, asks[n] / asked || 1) : null, now = simulate(m, works, rates, fleet), groups = new Map();
      works.forEach((w, j) => { const g = groups.get(w.key) || { type: w.t, now: w.p, busy: w.busy, known: !!w.p || !w.busy, at: [] }; g.at.push(j); groups.set(w.key, g); });
      const lines = [...groups.values()].map(g => {
        const mine = g.at.map(j => works[j]), sum = total(g.at.map(j => now.lines[j])), options = [];
        // Try each other good, moving one more building at a time (lowest level first), and rework the
        // whole base each time, since ships and goods are shared. `steps` are the changes one by one.
        const order = [...g.at].sort((x, y) => works[x].level - works[y].level);
        if (g.known) for (const p of m.produce) {
          if (p.b.id !== g.type.id || p === g.now || p.tech > (setup.tech?.[p.b.sp] || 0) || (!setup.festive && p.mat.ty === 15) || !(p.volume > 0)) continue;
          const steps = []; let before = now;
          for (let n = 1; n <= order.length; n++) {
            const moved = order.slice(0, n), s = simulate(m, works.map((w, j) => (moved.includes(j) ? { ...w, p } : w)), rates, fleet);
            if (moved.reduce((t, j) => t + s.lines[j].units, 0) > p.volume * GT.MARKET_SHARE) break;
            steps.push({ level: works[order[n - 1]].level, gain: s.profit - before.profit, total: s.profit - now.profit, change: change(m, before, s), slowest: Math.min(...s.lines.filter(l => l.p).map(l => l.k)) }); before = s;
          }
          if (!steps.length) continue;
          const top = steps.reduce((a, c, n) => (c.total > steps[a].total ? n : a), 0);
          options.push({ p, steps, first: steps[0].gain, count: steps[top].total > 0 ? top + 1 : 0, base: steps[top].total });
        }
        options.sort((a, c) => c.first / c.steps[0].level - a.first / a.steps[0].level);
        const top = options.reduce((a, c) => (c.base > (a?.base || 0) ? c : a), null);
        return { ...g, sum: { ...sum, base: 0 }, count: mine.length, levels: mine.reduce((t, w) => t + w.level, 0), eff: avg(mine.map(w => w.eff)), cond: Math.min(...mine.map(w => w.cond)), ship: avg(g.at.map(j => now.lines[j].k)), profit: sum.profit, options, best: top ? top.p : g.now, gain: top ? top.base : 0, move: top ? top.count : 0 };
      }).sort((a, c) => c.gain - a.gain || c.profit - a.profit);
      const use = new Map(rates); now.lines.forEach(l => { if (!l.p) return; for (const i of l.inputs) plus(use, i.mat.id, i.q); plus(use, l.p.r.out[0], -l.units); });
      const store = b.warehouse?.mats ? b.warehouse : wh.get(b.warehouseId), stock = new Map((store?.mats || []).map(x => [x.id, x.am]));
      const low = store ? [...use].filter(([, v]) => v > 1e-6).map(([id, v]) => ({ mat: mat.get(id) || { n: '#' + id }, perDay: v, stock: get(stock, id), days: get(stock, id) / v })).filter(x => x.days < 3).sort((a, c) => a.days - c.days) : [];
      return { id: b.id, name: b.name || planet?.n || 'Base', planet, planetId: b.planetId, free: (b.buildingSlots || []).filter(s => s.status === 1 && !s.building).length, lines, low, stockKnown: !!store, day: now, need: cargo(m, works, rates), later: setup.start > 1 ? cargo(m, works.map(w => ({ ...w, eff: w.eff / setup.start })), rates) : null, ship: fleet, profit: lines.reduce((t, l) => t + (l.known ? l.profit : 0), 0), gain: Math.max(0, ...lines.map(l => l.gain)) };
    });
    const all = new Map(), atEx = new Map();
    for (const w of warehouses) for (const x of w.mats || []) { plus(all, x.id, x.am); if (w.type === 3) plus(atEx, x.id, x.am); }
    const stock = [...all].map(([id, am]) => ({ mat: mat.get(id) || { n: '#' + id }, am, atEx: get(atEx, id), usual: any.usual(id), now: any.buyPrice(id) })).map(x => ({ ...x, value: x.am * (x.usual || 0) })).sort((a, b) => b.value - a.value);
    return { bases: out, stock, worth: stock.reduce((t, x) => t + x.value, 0) };
  }
  root.GTCompany = { analyse, simulate, cargo };
})(typeof window === 'undefined' ? globalThis : window);
