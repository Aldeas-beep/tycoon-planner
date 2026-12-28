// Every calculation the dashboard shows. Money is in cents, time in hours or days as named.
// Rules come from wiki.galactictycoons.com (production, workforce, buildings, ships).
(function (root) {
  const SPECS = { 1: 'Construction', 2: 'Manufacturing', 3: 'Agriculture', 4: 'Resource extraction', 5: 'Metallurgy', 6: 'Chemistry', 7: 'Electronics', 8: 'Food production', 10: 'Science' };
  const REPAIR_DAYS = 40, MARKET_SHARE = 0.25;
  const median = a => { const s = [...a].sort((x, y) => x - y), n = s.length; return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : null; };

  function model(game, market, setup = {}) {
    const s = { basis: 'avg', planet: 0, bonus: 1, perk: 0, tech: {}, overhead: 0, ...setup };
    const mat = new Map(game.materials.map(m => [m.id, m]));
    const mk = new Map(market.mats.map(m => [m.id, m]));
    const planet = game.planets.find(p => p.id === s.planet) || null;
    const ok = v => (v > 0 ? v : null);
    // The game's average is weighted by sales, so one day of dumping can halve it. The middle day of the
    // last week is a better guide. s.day picks one past day's prices instead.
    const days = m => (m.h || []).filter(d => d[1] > 0 && d[0] < String(market.at).slice(0, 10)).map(d => d[1]);
    const typical = m => { const h = days(m); return h.length >= 3 ? median(h) : ok(m.a) ?? ok(m.c); }, memo = new Map();
    const past = (m, day) => ok((m.h || []).find(d => String(d[0]).slice(0, 10) === day)?.[1]) ?? typical(m);
    const price = id => { if (!memo.has(id)) { const m = mk.get(id); memo.set(id, !m ? null : s.day ? past(m, s.day) : s.basis === 'now' ? ok(m.c) ?? ok(m.a) : typical(m)); } return memo.get(id); };
    const buyPrice = id => { const m = mk.get(id); return m ? ok(m.c) ?? ok(m.a) : null; };
    const sold = id => { const h = (mk.get(id)?.h || []).filter(d => d[0] < String(market.at).slice(0, 10)); /* skip today, it is part-way through */ return h.length ? h.reduce((t, d) => t + (d[2] || 0), 0) / h.length : 0; };
    const sum = (list, f = price) => { let t = 0; for (const [id, am] of list) { const p = f(id); if (p == null) return null; t += p * am; } return t; };

    // Cost of keeping 1 worker of each type supplied for a day (amounts are per 1,000 workers).
    const workerDay = [0, 0, 0, 0], workerTons = [0, 0, 0, 0], unpriced = [];
    for (const w of game.workers) for (const [id, am] of w.cons) {
      workerTons[w.ty - 1] += (mat.get(id)?.w || 0) * am / 1000 * (1 + s.overhead / 100);
      const p = price(id); if (p == null) unpriced.push(id); else workerDay[w.ty - 1] += p * am / 1000 * (1 + s.overhead / 100);
    }

    const tierKit = { 2: 'Pressure Sealant Kit', 3: 'Composite Shielding', 4: 'Nanoweave Shielding' };
    function construction(b, pl = planet, f = buyPrice) {
      const list = b.cm.map(x => [...x]);
      const t = pl?.tier;
      if (t >= 2) { const k = game.materials.find(m => m.n === tierKit[t]); if (k) list.push([k.id, 8 * b.tier]); }
      return list.length ? sum(list, f) : null;
    }

    // Cheapest housing for each worker type.
    const housing = [0, 1, 2, 3].map(i => {
      let best = null;
      for (const b of game.buildings) { const cap = b.wh?.[i] || 0; if (!cap) continue; const c = construction(b); if (c != null && (!best || c / cap < best.cost / best.cap)) best = { b, cap, cost: c }; }
      return best;
    });

    function site(r) { // speed from the planet, and which planet
      if (r.ty === 2) return { mul: 1, planet };
      const rate = p => (r.ty === 1 ? p.mats.find(a => a[0] === r.out[0])?.[1] || 0 : p.fert || 0) / 100;
      if (planet) return { mul: rate(planet), planet };
      let best = { mul: 0, planet: null };
      for (const p of game.planets) { const v = rate(p); if (v > best.mul) best = { mul: v, planet: p }; }
      return best;
    }

    const wagesOf = b => (b.wn || []).reduce((t, n, i) => t + n * workerDay[i], 0);
    const usual = id => { const m = mk.get(id); return m ? typical(m) : null; };
    const bById = new Map(game.buildings.map(b => [b.id, b]));
    const produce = [];
    for (const r of game.recipes) {
      const b = bById.get(r.b); if (!b || !r.out || !(r.t > 0)) continue;
      if (!s.festive && mat.get(r.out[0])?.ty === 15) continue; // event goods
      const at = site(r); if (!(at.mul > 0)) continue;
      const tech = s.tech[b.sp] || 0;
      if ((r.tech || 0) > tech && s.lockTech) continue;
      const speed = (1 + tech * 0.05 + s.perk) * at.mul * s.bonus;
      const cycles = 1440 / r.t * speed;
      const out = price(r.out[0]), inputs = sum(r.in); if (out == null || inputs == null) continue;
      const units = cycles * r.out[1];
      const wages = wagesOf(b);
      const build = construction(b, at.planet);
      // 100% to 0% condition in 40 days at full speed; faster than 100% does not wear faster.
      const repair = (build || 0) / REPAIR_DAYS * Math.min(1, speed);
      const revenue = units * out, supplies = cycles * inputs;
      const profit = revenue - supplies - wages - repair;
      let homes = 0, homePlots = 0, housed = true;
      (b.wn || []).forEach((n, i) => { if (!n) return; const h = housing[i]; if (!h) { housed = false; return; } homes += n / h.cap * h.cost; homePlots += n / h.cap; });
      const vol = sold(r.out[0]);
      produce.push({ id: r.id, r, b, mat: mat.get(r.out[0]), speed, planet: at.planet, abundance: at.mul, units, revenue, supplies, wages, repair, profit,
        margin: revenue ? profit / revenue : 0, volume: vol, share: vol ? units / vol : Infinity, sells: vol > 0 && units <= vol * MARKET_SHARE,
        capital: build == null || !housed ? null : build + homes, build, plots: 1 + homePlots, tech: r.tech || 0,
        tons: units * (mat.get(r.out[0])?.w || 0) });
    }
    produce.sort((a, b) => b.profit - a.profit);
    for (const p of produce) p.payback = p.capital != null && p.profit > 0 ? p.capital / p.profit : null;

    function trades(budget = Infinity) {
      const res = [];
      for (const m of market.mats) {
        if (!s.festive && mat.get(m.id)?.ty === 15) continue;
        const hist = (m.h || []).filter(d => d[1] > 0 && d[2] > 0), vol = sold(m.id);
        const med = median(hist.map(d => d[1])); if (!(m.a > 0) || med == null || hist.length < 3) continue;
        const fed = Math.min(...m.o.filter(o => o[2]).map(o => o[0]), Infinity);
        const fair = Math.min(m.a, med, fed); // never assume you can resell above the Federal Reserve
        let qty = 0, cost = 0, top = 0;
        for (const [p, q] of m.o) { if (p > fair * 0.95) break; const n = Math.min(q, Math.max(0, vol - qty), Math.floor((budget - cost) / p)); qty += n; cost += n * p; if (n) top = p; }
        const above = m.c > 0 ? m.c / fair - 1 : null;
        res.push({ mat: mat.get(m.id) || { id: m.id, n: '#' + m.id }, now: m.c, fair, vol, qty, cost, top, gain: qty * fair - cost, roi: cost ? (qty * fair - cost) / cost : 0, above, hist: m.h });
      }
      return { buy: res.filter(t => t.gain > 0).sort((a, b) => b.gain - a.gain), sell: res.filter(t => t.above > 0.05 && t.vol > 0).sort((a, b) => b.above * b.fair * b.vol - a.above * a.fair * a.vol) };
    }

    // Best set of level 1 buildings for a budget and free plots. Each product is limited to a
    // quarter of its daily sales. Tries many trade-offs between cash and plots, keeps the best.
    function plan(budget, plots, all = produce) {
      const cand = all.filter(p => p.profit > 0 && p.capital != null && p.sells && p.capital <= budget);
      const price1 = count => {
        const need = [0, 0, 0, 0]; let cost = 0, n = 0, profit = 0;
        for (const [p, k] of count) { p.b.wn.forEach((w, i) => (need[i] += w * k)); cost += p.build * k; n += k; profit += p.profit * k; }
        const homes = []; need.forEach((w, i) => { if (!w) return; const k = Math.ceil(w / housing[i].cap); homes.push({ b: housing[i].b, k }); cost += k * housing[i].cost; n += k; });
        return { cost, plots: n, profit, homes };
      };
      let best = { count: new Map(), cost: 0, plots: 0, profit: 0, homes: [] };
      for (let step = 0; step <= 40; step++) {
        const f = step / 40, order = [...cand].sort((a, b) => b.profit / (f * b.capital / budget + (1 - f) * b.plots / plots) - a.profit / (f * a.capital / budget + (1 - f) * a.plots / plots));
        const count = new Map(), used = new Map(); let cur = price1(count);
        for (const p of order) for (;;) {
          const u = (used.get(p.mat.id) || 0) + p.units; if (u > p.volume * MARKET_SHARE) break;
          const next = new Map(count).set(p, (count.get(p) || 0) + 1), e = price1(next);
          if (e.cost > budget || e.plots > plots) break;
          count.set(p, next.get(p)); used.set(p.mat.id, u); cur = e;
        }
        if (cur.profit > best.profit) best = { count, ...cur };
      }
      return { ...best, items: [...best.count].map(([p, k]) => ({ p, k })).sort((a, b) => b.p.profit * b.k - a.p.profit * a.k) };
    }
    return { usual, wages: wagesOf, supplyTons: b => (b.wn || []).reduce((t, n, i) => t + n * workerTons[i], 0), price, buyPrice, mat, produce, trades, plan, housing, workerDay, unpriced };
  }

  // New companies run faster for 14 days: production, flights and research, but not what workers use.
  const START = [[4, 5], [12, 4], [36, 3], [96, 2], [240, 1.5], [336, 1.2]]; // until this many hours old, speed
  function startBonus(founded, now = Date.now()) {
    const t0 = Date.parse(founded), age = (now - t0) / 36e5, at = START.findIndex(x => age < x[0]);
    if (!(age >= -1) || at < 0) return { mul: 1, until: null, next: 1, end: null };
    return { mul: START[at][1], until: t0 + START[at][0] * 36e5, next: START[at + 1]?.[1] || 1, end: t0 + START.at(-1)[0] * 36e5 };
  }
  // Production speed from company perks: `add` joins the technology bonus, `mul` multiplies everything.
  const perkSpeed = perks => { const o = { add: 0, mul: 1 }; for (const p of perks || []) { if (p.id === 4) o.add += 0.02 * p.lvl; if (p.id === 20 && p.lvl) o.add += 0.25; if (p.id === 26 && p.lvl) o.add += 0.05; if (p.id === 21 && p.lvl) o.mul *= 0.85; } return o; };

  // Ships. power is 0.2 to 1. ship: {emptyWeight, emitters, reactors, condition, boost, emitter, reactor}
  function flight(ship, cargo, distance, power) {
    if (!(distance > 0)) return { hours: 0, fuel: 0, ratio: 0 };
    const time = pw => {
      const ratio = 1000 * ship.emitters * pw / (ship.emptyWeight + cargo);
      const acc = ship.emitter.acceleration * (ratio >= 1 ? ratio : Math.pow(ratio, 1.7));
      const v = ship.emitter.maxSpeed * (ratio >= 1 ? 1 + (ratio - 1) * 0.15 : 1 - Math.pow(1 - ratio, 1.3));
      const ta = v / acc, da = acc * ta * ta / 2;
      return { ratio, base: da >= distance ? Math.sqrt(2 * distance / acc) : ta + (distance - da) / v };
    };
    // The game's simulation shows 20% efficiency at full power, with no floor.
    const t = time(power), eff = 1 - (power - 0.2);
    return { ratio: t.ratio, eff, hours: t.base / Math.min(1, (ship.condition ?? 1) + 0.2) / 4 / (ship.boost || 1),
      fuel: ship.reactors * ship.reactor.fuelConsumption / eff * time(0.5).base * (ship.fuelPerk || 1) };
  }
  // Cheapest way to move `total` tonnes within `limit` hours. Compares trips, load split and power for each leg.
  function haul(ship, { total, distance, limit = Infinity, emptyReturn = true }) {
    const min = Math.max(1, Math.ceil(total / ship.capacity)), P = [];
    for (let p = 20; p <= 100; p += 5) P.push(p / 100);
    const options = [];
    for (let n = min; n <= min + 12; n++) {
      const load = total / n, back = emptyReturn ? n - 1 : 0;
      const out = P.map(p => ({ p, ...flight(ship, load, distance, p) })), ret = back ? P.map(p => ({ p, ...flight(ship, 0, distance, p) })) : [{ p: 0, hours: 0, fuel: 0 }];
      for (const a of out) for (const b of ret) options.push({ trips: n, load, out: a, back: b, hours: a.hours * n + b.hours * back, fuel: a.fuel * n + b.fuel * back });
    }
    options.sort((a, b) => a.hours - b.hours || a.fuel - b.fuel);
    const front = []; let low = Infinity; for (const o of options) if (o.fuel < low - 1e-9) { front.push(o); low = o.fuel; }
    const within = front.filter(o => o.hours <= limit);
    return { front, best: within.at(-1) || null, fastest: front[0], cheapest: front.at(-1) };
  }
  root.GT = { startBonus, perkSpeed, model, flight, haul, SPECS, median, MARKET_SHARE };
})(typeof window === 'undefined' ? globalThis : window);
