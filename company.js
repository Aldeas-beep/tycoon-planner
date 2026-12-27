// Turns the company, bases and warehouses from the game API into advice. Money is in cents.
(function (root) {
  const avg = a => a.reduce((t, v) => t + v, 0) / a.length;
  const cond = x => { const c = x.cond ?? 1; return c > 2 ? c / 100 : c; }; // the API sends 0 to 1; accept percent too
  // Profit a day for one building, given its level and how well it is running (0 to 1).
  const atWork = (p, level, eff) => ((p.revenue - p.supplies - p.repair) * eff - p.wages) * level;

  function analyse(game, market, setup, bases, warehouses, freight = () => null) {
    const recipe = new Map(game.recipes.map(r => [r.id, r])), type = new Map(game.buildings.map(b => [b.id, b]));
    const mat = new Map(game.materials.map(m => [m.id, m])), planets = new Map(game.planets.map(p => [p.id, p]));
    const any = GT.model(game, market, setup), wh = new Map(warehouses.map(w => [w.id, w]));
    const out = bases.map(b => {
      const planet = planets.get(b.planetId), m = GT.model(game, market, { ...setup, planet: b.planetId, lockTech: false, festive: true });
      const byRecipe = new Map(m.produce.map(p => [p.id, p])), wf = b.workforce;
      const staffed = i => { const need = wf?.workersNeeded?.[i] || 0; return (wf?.workersSatisfaction?.[i] ?? 1) * (need ? Math.min(1, (wf.workersCount?.[i] || 0) / need) : 1); };
      const use = new Map(), add = (id, v) => use.set(id, (use.get(id) || 0) + v);
      const slots = b.buildingSlots || [], groups = new Map(), works = [], made = new Map(), need = new Map(), plus = (m2, id, v) => m2.set(id, (m2.get(id) || 0) + v);
      for (const { building: x } of slots) {
        const t = x && type.get(x.type); if (!t?.wn?.some(Boolean)) continue; // housing, warehouse, headquarters
        const eff = avg(t.wn.map((n, i) => (n ? staffed(i) : null)).filter(v => v != null)) * Math.min(1, cond(x) + 0.2);
        const now = byRecipe.get(x.task?.rId) || null; works.push({ x, t, eff, now });
        if (now) { for (const [id, am] of now.r.in) plus(need, id, am * now.units / now.r.out[1] * eff * x.level); plus(made, now.r.out[0], now.units * eff * x.level); }
      }
      for (const c of wf?.consumptionMaterials || []) plus(need, c.matId, c.rate);
      // What the base makes for itself is never shipped.
      const wt = id => mat.get(id)?.w || 0, away = (id, q, other) => q * wt(id) * (q > 0 ? 1 - Math.min(1, (other.get(id) || 0) / Math.max(q, 1e-9)) : 0);
      let outT = 0, inT = 0; for (const [id, q] of made) outT += away(id, q, need); for (const [id, q] of need) inT += away(id, q, made);
      const ship = planet ? freight(planet, outT, inT) : null, rate = ship?.rate || 0;
      const share = (id, own, other) => 1 - Math.min(1, (other.get(id) || 0) / Math.max(own.get(id) || 0, 1e-9));
      // Every line of the sum for one good in one building, per day.
      const sums = (p, level, eff, running) => {
        const k = eff * level, q = p.units * k, c = q / p.r.out[1];
        const inputs = p.r.in.map(([id, am]) => ({ mat: mat.get(id), q: am * c, cost: m.price(id) * am * c, tons: am * c * wt(id) * (need.get(id) && running ? share(id, need, made) : 1 - Math.min(1, (made.get(id) || 0) / (am * c))) }));
        const outTons = q * wt(p.r.out[0]) * (running ? share(p.r.out[0], made, need) : 1 - Math.min(1, (need.get(p.r.out[0]) || 0) / q));
        const inTons = inputs.reduce((t, i) => t + i.tons, 0) + m.supplyTons(p.b) * level, base = atWork(p, level, eff), shipOut = outTons * rate, shipIn = inTons * rate;
        return { p, units: q, sales: p.revenue * k, inputs, wages: p.wages * level, repair: p.repair * k, outTons, inTons, shipOut, shipIn, before: base, profit: base - shipOut - shipIn };
      };
      const join = (a, c) => { if (!a) return c; const o = { ...a, inputs: a.inputs.map((i, n) => ({ ...i, q: i.q + c.inputs[n].q, cost: i.cost + c.inputs[n].cost })) }; for (const f of ['units', 'sales', 'wages', 'repair', 'outTons', 'inTons', 'shipOut', 'shipIn', 'before', 'profit']) o[f] += c[f]; return o; };
      for (const { x, t, eff, now } of works) {
        const key = `${x.type}/${x.task?.rId || 0}`, g = groups.get(key) || { type: t, now, busy: !!x.task, count: 0, levels: 0, idle: 0, known: true, sum: null, effs: [], cond: 9, all: new Map() };
        g.count++; g.levels += x.level; g.effs.push(eff); g.cond = Math.min(g.cond, cond(x));
        if (now) g.sum = join(g.sum, sums(now, x.level, eff, true)); else if (x.task) g.known = false; else g.idle -= m.wages(t) * x.level + m.supplyTons(t) * x.level * rate;
        for (const p of m.produce) if (p.b.id === x.type && p !== now && p.tech <= (setup.tech?.[p.b.sp] || 0) && (setup.festive || p.mat.ty !== 15) && p.volume > 0) g.all.set(p.id, join(g.all.get(p.id), sums(p, x.level, eff, false)));
        groups.set(key, g);
      }
      for (const g of groups.values()) if (g.now && recipe.get(g.now.id)) { for (const i of g.sum.inputs) add(i.mat.id, i.q); add(g.now.r.out[0], -g.sum.units); }
      const lines = [...groups.values()].map(g => {
        const options = [...g.all.values()].filter(o => o.units <= o.p.volume * GT.MARKET_SHARE).sort((a, c) => c.profit - a.profit), profit = g.sum ? g.sum.profit : g.idle, top = options[0];
        const better = g.known && top && top.profit > profit;
        return { ...g, profit, options, eff: avg(g.effs), best: better ? top.p : g.now, bestProfit: better ? top.profit : profit, gain: better ? top.profit - profit : 0 };
      }).sort((a, c) => c.gain - a.gain || c.profit - a.profit);
      for (const c of wf?.consumptionMaterials || []) add(c.matId, c.rate);
      const store = b.warehouse?.mats ? b.warehouse : wh.get(b.warehouseId), stock = new Map((store?.mats || []).map(x => [x.id, x.am]));
      const low = store ? [...use].filter(([, v]) => v > 1e-6).map(([id, v]) => ({ mat: mat.get(id) || { n: '#' + id }, perDay: v, stock: stock.get(id) || 0, days: (stock.get(id) || 0) / v })).filter(x => x.days < 3).sort((a, c) => a.days - c.days) : [];
      return { ship, outT, inT, id: b.id, name: b.name || planet?.n || 'Base', planet, planetId: b.planetId, free: slots.filter(s => s.status === 1 && !s.building).length, lines, low, stockKnown: !!store, profit: lines.reduce((t, l) => t + (l.known ? l.profit : 0), 0), gain: lines.reduce((t, l) => t + l.gain, 0) };
    });
    const total = new Map(), atEx = new Map();
    for (const w of warehouses) for (const x of w.mats || []) { total.set(x.id, (total.get(x.id) || 0) + x.am); if (w.type === 3) atEx.set(x.id, (atEx.get(x.id) || 0) + x.am); }
    const stock = [...total].map(([id, am]) => ({ mat: mat.get(id) || { n: '#' + id }, am, atEx: atEx.get(id) || 0, usual: any.usual(id), now: any.buyPrice(id) })).map(x => ({ ...x, value: x.am * (x.usual || 0) })).sort((a, b) => b.value - a.value);
    return { bases: out, stock, worth: stock.reduce((t, x) => t + x.value, 0) };
  }
  root.GTCompany = { analyse, atWork };
})(typeof window === 'undefined' ? globalThis : window);
