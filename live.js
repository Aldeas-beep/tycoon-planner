// Live data for the self-hosted version. The API key goes only to the game's own API.
const GTLive = (() => {
  const API = 'https://api.g2.galactictycoons.com', amt = l => (l || []).map(x => [x.id ?? x.i, x.am ?? x.a]);
  const get = async (p, key) => { const r = await fetch(API + p, key ? { headers: { Authorization: 'Bearer ' + key } } : {}); if (!r.ok) throw Error(r.status === 401 || r.status === 403 ? 'The game refused this key' : r.status === 429 ? 'Too many requests. Wait a few minutes' : 'The game API answered ' + r.status); return r.json(); };
  async function load() {
    const [g, m] = await Promise.all([get('/gamedata.json'), get('/public/exchange/mat-details')]), ly = g.galaxyConfig.pxToLY;
    return [{ materials: g.materials.map(x => ({ id: x.id, n: x.name, w: x.weight, ty: x.type })),
      recipes: g.recipes.map(r => ({ id: r.id, b: r.producedIn, ty: r.type, t: r.timeMinutes, tech: r.reqTech, in: amt(r.inputs), out: amt([r.output])[0] })),
      buildings: g.buildings.map(b => ({ id: b.id, n: b.name, cm: amt(b.constructionMaterials), wn: b.workersNeeded, wh: b.workersHousing, sp: b.specialization, tier: b.tier })),
      workers: g.workers.map(w => ({ ty: w.type, cons: w.consumables.map(c => [c.matId, c.amount, c.essential ? 1 : 0]) })),
      planets: g.systems.flatMap(s => (s.planets || []).map(p => ({ id: p.id, n: p.name, x: p.x / ly, y: p.y / ly, tier: p.tier, fert: p.fert, mats: (p.mats || []).map(a => [a.id, a.ab]) }))),
      emitters: g.shipEmitters.map(e => ({ ...e, name: `${g.materials.find(q => q.id === e.cost)?.name} (${e.maxSpeed} ly/h)` })), reactors: g.shipReactors },
    { at: new Date().toISOString(), mats: m.materials.map(x => ({ id: x.matId, c: x.currentPrice, a: x.avgPrice, o: x.orders.map(o => [o.unitPrice, o.qty, o.cId === 1 ? 1 : 0]), h: x.priceHistory.map(d => [d.date, d.avgPrice, d.qtySold, d.qtyRemaining]) })) }];
  }
  return { load, company: async key => {
    const c = await get('/public/company', key);
    // Keep going without bases or stock if one of them fails.
    const [bases, warehouses] = await Promise.all(['bases', 'warehouses'].map(p => get('/public/company/' + p, key).catch(e => (console.warn(p, e), null))));
    return { c, bases, warehouses };
  } };
})();
