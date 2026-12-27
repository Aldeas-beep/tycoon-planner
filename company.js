// Turns the company, bases and warehouses from the game API into advice. Money is in cents.
(function (root) {
  const avg = a => a.reduce((t, v) => t + v, 0) / a.length;
  const cond = x => { const c = x.cond ?? 1; return c > 2 ? c / 100 : c; }; // the API sends 0 to 1; accept percent too
  // Profit a day for one building, given its level and how well it is running (0 to 1).
  const atWork = (p, level, eff) => ((p.revenue - p.supplies - p.repair) * eff - p.wages) * level;

  function analyse(game, market, setup, bases, warehouses) {
    const recipe = new Map(game.recipes.map(r => [r.id, r])), type = new Map(game.buildings.map(b => [b.id, b]));
    const mat = new Map(game.materials.map(m => [m.id, m])), planets = new Map(game.planets.map(p => [p.id, p]));
    const any = GT.model(game, market, setup), wh = new Map(warehouses.map(w => [w.id, w]));
    const out = bases.map(b => {
      const planet = planets.get(b.planetId), m = GT.model(game, market, { ...setup, planet: b.planetId, lockTech: false, festive: true });
      const byRecipe = new Map(m.produce.map(p => [p.id, p])), wf = b.workforce;
      const staffed = i => { const need = wf?.workersNeeded?.[i] || 0; return (wf?.workersSatisfaction?.[i] ?? 1) * (need ? Math.min(1, (wf.workersCount?.[i] || 0) / need) : 1); };
      const use = new Map(), add = (id, v) => use.set(id, (use.get(id) || 0) + v);
      const slots = b.buildingSlots || [], groups = new Map();
      for (const { building: x } of slots) {
        const t = x && type.get(x.type); if (!t?.wn?.some(Boolean)) continue; // housing, warehouse, headquarters
        const eff = avg(t.wn.map((n, i) => (n ? staffed(i) : null)).filter(v => v != null)) * Math.min(1, cond(x) + 0.2);
        const now = byRecipe.get(x.task?.rId) || null, r = recipe.get(x.task?.rId);
        if (r && now) { const c = 1440 / r.t * now.speed * eff * x.level; for (const [id, am] of r.in) add(id, am * c); add(r.out[0], -r.out[1] * c); }
        const profit = now ? atWork(now, x.level, eff) : x.task ? null : -m.wages(t) * x.level;
        const options = m.produce.filter(p => p.b.id === x.type && p.tech <= (setup.tech?.[p.b.sp] || 0) && (setup.festive || p.mat.ty !== 15 || p === now) && p.volume > 0 && p.units * eff * x.level <= p.volume * GT.MARKET_SHARE)
          .map(p => ({ p, profit: atWork(p, x.level, eff) })).sort((a, c) => c.profit - a.profit);
        const key = `${x.type}/${x.task?.rId || 0}`, g = groups.get(key) || { type: t, now, busy: !!x.task, count: 0, levels: 0, profit: 0, known: true, bestProfit: 0, best: options[0]?.p || null, effs: [], cond: 9 };
        g.count++; g.levels += x.level; g.effs.push(eff); g.cond = Math.min(g.cond, cond(x));
        if (profit == null) g.known = false; else g.profit += profit;
        g.bestProfit += options[0]?.profit ?? 0; groups.set(key, g);
      }
      const lines = [...groups.values()].map(g => ({ ...g, eff: avg(g.effs), gain: g.known && g.best && g.best !== g.now ? Math.max(0, g.bestProfit - g.profit) : 0 })).sort((a, c) => c.gain - a.gain || c.profit - a.profit);
      for (const c of wf?.consumptionMaterials || []) add(c.matId, c.rate);
      const store = b.warehouse?.mats ? b.warehouse : wh.get(b.warehouseId), stock = new Map((store?.mats || []).map(x => [x.id, x.am]));
      const low = store ? [...use].filter(([, v]) => v > 1e-6).map(([id, v]) => ({ mat: mat.get(id) || { n: '#' + id }, perDay: v, stock: stock.get(id) || 0, days: (stock.get(id) || 0) / v })).filter(x => x.days < 3).sort((a, c) => a.days - c.days) : [];
      return { id: b.id, name: b.name || planet?.n || 'Base', planet, planetId: b.planetId, free: slots.filter(s => s.status === 1 && !s.building).length, lines, low, stockKnown: !!store, profit: lines.reduce((t, l) => t + (l.known ? l.profit : 0), 0), gain: lines.reduce((t, l) => t + l.gain, 0) };
    });
    const total = new Map(), atEx = new Map();
    for (const w of warehouses) for (const x of w.mats || []) { total.set(x.id, (total.get(x.id) || 0) + x.am); if (w.type === 3) atEx.set(x.id, (atEx.get(x.id) || 0) + x.am); }
    const stock = [...total].map(([id, am]) => ({ mat: mat.get(id) || { n: '#' + id }, am, atEx: atEx.get(id) || 0, usual: any.usual(id), now: any.buyPrice(id) })).map(x => ({ ...x, value: x.am * (x.usual || 0) })).sort((a, b) => b.value - a.value);
    return { bases: out, stock, worth: stock.reduce((t, x) => t + x.value, 0) };
  }
  root.GTCompany = { analyse, atWork };
})(typeof window === 'undefined' ? globalThis : window);
