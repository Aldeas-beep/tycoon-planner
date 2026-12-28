// Designs a ship for one job. Flight and fuel rules come from the game wiki and match the game's
// own simulation. Part counts and hull weight are fitted to 14 pages of the game's builder
// (500 to 2,000 t of cargo with Hydrogen Generators, 5,000 t with Fission Reactors, 500 t with Antimatter).
// `parts` can be changed. Tank is 1 small, 2 medium, 3 large. Heat and radiation shielding are 1 none, 2 light, 3 heavy.
(function (root) {
  const PURPOSES = [{ id: 'exchange', name: 'Base to the exchange and back' }]; // add more jobs here
  // hullBase in t. hull (t) and bays are per 100 t of cargo space. tank (segments) and the tank weights (t) are per
  // reactor tank, for a medium tank. Each kind of shielding adds a share of the empty weight,
  // compounding, known at 500 t of cargo only. The rest are t of empty weight that one part covers.
  // Ships of `heavyFrom` t empty or more take Tiridium plates. That switch point is a guess between 621 and 1,645 t.
  const PARTS = { hullBase: 21, hull: 25, bays: 1, plate: 20, heavyPlate: 80, heavyFrom: 1000, interior: 75, bridge: 300, tank: 2, tankWeight: 5, fissionTank: 4.25, antimatterTank: 69 / 14, lightAdds: 0.014, heavyAdds: 0.069, lightPiece: 150, heavyPiece: 75 };
  const POWERS = []; for (let p = 20; p <= 100; p += 5) POWERS.push(p / 100);
  const KIT = 113, ID = { bays: 105, plates: 104, welding: 108, heavyPlates: 137, fusion: 19, heat: 111, rad: 81, interior: 103, tank: 106, bridge: 118 };

  const reactorsFor = (emitter, n, reactor) => Math.max(1, Math.ceil(n * emitter.energyDraw / reactor.energy - 1e-9));
  const TANK = { 1: { weight: 0.4, segments: 0.5, fuel: 0.5 }, 2: { weight: 1, segments: 1, fuel: 1 }, 3: { weight: 1.5, segments: 1.5, fuel: 1.5 } };
  const tankSize = d => d.fuelCapacity || d.reactors * d.reactor.fuelCapacity * TANK[d.tank || 2].fuel;
  const shield = (level, light, heavy) => ({ 2: light, 3: heavy }[level] || 0);
  const shieldTimes = (d, parts) => [d.heat, d.rad].reduce((t, v) => t * (1 + shield(v, parts.lightAdds, parts.heavyAdds)), 1);
  const damageCut = d => shield(d.heat, 0.1, 0.2) + shield(d.rad, 0.1, 0.2);
  const tanksOf = d => d.reactors * (d.reactor.tanks || 1);
  const fixedWeight = (d, parts) => parts.hullBase + d.emitters * d.emitter.weight + d.reactors * d.reactor.weight + tanksOf(d) * ({ 2: parts.fissionTank, 3: parts.antimatterTank }[d.reactor.type] ?? parts.tankWeight) * TANK[d.tank || 2].weight;
  const emptyWeight = (d, parts) => (fixedWeight(d, parts) + d.capacity * parts.hull / 100) * shieldTimes(d, parts);
  // Hull weight per 100 t of space, from a real ship's empty weight.
  const hullFrom = (d, empty, parts = PARTS) => Math.max(1, (empty / shieldTimes(d, parts) - fixedWeight(d, parts)) / d.capacity * 100);
  // Everything needed to build a ship, as a Map of material id to count.
  const partList = (d, parts) => {
    const up = n => Math.ceil(n - 1e-9), c = d.capacity / 100, w = emptyWeight(d, parts), heavy = w >= parts.heavyFrom, plates = w / (heavy ? parts.heavyPlate : parts.plate), m = new Map(), add = (id, n) => { if (n > 0) m.set(id, (m.get(id) || 0) + up(n)); };
    add(d.reactor.cost, d.reactors); add(d.emitter.cost, d.emitters); add(ID.interior, w / parts.interior); add(ID.tank, tanksOf(d) * parts.tank * TANK[d.tank || 2].segments);
    add(ID.bays, c * parts.bays); add(heavy ? ID.heavyPlates : ID.plates, plates); add(heavy ? ID.fusion : ID.welding, plates); add(ID.bridge, w / parts.bridge);
    for (const k of ['heat', 'rad']) if (d[k] > 1) add(ID[k], w / shield(d[k], parts.lightPiece, parts.heavyPiece)); return m;
  };
  const priceOf = (list, price) => { let t = 0; for (const [id, n] of list) { const p = price(id); if (p == null) return null; t += p * n; } return t; };
  const buildCost = (d, parts, price) => priceOf(partList(d, parts), price);
  // The game reuses matching parts of the old ship and refunds nothing for the rest.
  const refitCost = (from, to, parts, price) => { const have = partList(from, parts); return priceOf([...partList(to, parts)].map(([id, n]) => [id, Math.max(0, n - (have.get(id) || 0))]), price); };

  // Round trips a ship can make a day. It can only leave every `step` hours while the player is
  // awake. `sleep` hours in a row each day have no dispatches, though a ship in flight keeps going.
  const memo = new Map();
  function tripsPerDay(out, back, step, sleep) {
    step = Math.max(0.05, step); const awake = 24 - Math.min(23.9, Math.max(0, sleep)), e = 1e-6, up = h => Math.ceil(h / step - e) * step;
    if (awake >= 24) return 24 / (up(out) + up(back));
    // When the day divides evenly into slots, only the rounded times matter, so answers repeat.
    const even = Math.abs(24 / step - Math.round(24 / step)) < e; if (even) { out = up(out); back = up(back); }
    const key = even ? `${Math.round(out / step)},${Math.round(back / step)},${step},${sleep}` : ''; if (even && memo.has(key)) return memo.get(key);
    const leave = t => { const day = Math.floor((t + e) / 24), slot = Math.max(0, Math.ceil((t - day * 24) / step - e)) * step; return slot < awake - e ? day * 24 + slot : (day + 1) * 24; };
    const seen = new Map(); let t = 0, r;
    for (let n = 0; ; n++) { const at = Math.round((t % 24) * 1e4); if (seen.has(at)) { const [m, from] = seen.get(at); r = (n - m) / ((t - from) / 24); break; } seen.set(at, [n, t]); t = leave(leave(t + out) + back); }
    if (even) { if (memo.size > 20000) memo.clear(); memo.set(key, r); } return r;
  }
  const legsPerDay = (leg, step, sleep) => 2 * tripsPerDay(leg, leg, step, sleep);

  // Cheapest power for each leg that still moves the daily tonnage with one ship. One tank has to last
  // the round trip, so the ship only refuels at the exchange, unless `job.refuel` allows it at both ends.
  function run(d, job, parts, price) {
    const fuelPrice = price(d.reactor.fuelId); if (fuelPrice == null || !(job.distance > 0)) return null;
    const s = { ...d, emptyWeight: d.empty || emptyWeight(d, parts), condition: 1, boost: job.boost || 1 };
    const back = d.capacity * job.backLoad, tank = tankSize(d);
    let most = 0; const legs = load => { const all = POWERS.map(p => ({ p, ...GT.flight(s, load, job.distance, p) })); most += Math.max(...all.map(f => f.fuel)); return all.filter(f => f.fuel <= tank); };
    const out = legs(d.capacity), ret = legs(back), needs = job.perDay / d.capacity, step = job.interval || 1, sleep = job.sleep || 0;
    let best = null, quick = null;
    for (const a of out) for (const b of ret) {
      const x = { out: a, back: b, hours: a.hours + b.hours, fuel: a.fuel + b.fuel };
      if (!job.refuel && x.fuel > tank) continue;
      const better = !best || x.fuel < best.fuel - 1e-9 || (x.fuel < best.fuel + 1e-9 && x.hours < best.hours);
      if (better && 24 / x.hours >= needs - 1e-9 && tripsPerDay(a.hours, b.hours, step, sleep) >= needs - 1e-9) best = x;
      if (!quick || x.hours < quick.hours) quick = x;
    }
    const x = best || quick; if (!x) return null;
    const cost = buildCost(d, parts, price); if (cost == null) return null;
    const kit = price(KIT), repair = kit == null ? null : x.hours * 0.004 * (1 - damageCut(d)) * Math.ceil(s.emptyWeight / 10) * kit;
    const trips = tripsPerDay(x.out.hours, x.back.hours, step, sleep);
    return { d, ...x, best: !!best, tank, roomy: most <= tank, trips, needs, canMove: trips * d.capacity, keepsUp: !!best, empty: s.emptyWeight, fuelPerT: x.fuel * fuelPrice / d.capacity, runPerT: (x.fuel * fuelPrice + (job.countRepairs ? repair || 0 : 0)) / d.capacity, cost, repair, every: d.capacity / job.perDay };
  }

  // job: {distance, perDay, backLoad 0..1, maxWait days, payback days, boost,
  // interval and sleep hours, refit (change current ships, or build new ones), ships (how many alike share the job),
  // others (the player's other ships, for refit prices), tank, heat and rad (a level, or nothing to let the design choose)}
  // base: the ship to beat. Costs are for all the ships on the job.
  // Payback is counted against the current ships when they can do the job. When they can't, their fuel
  // says nothing about the job. Then the pick is the ship with the lowest refit cost plus fuel over the payback days,
  // which means any dearer ship would take longer than that to pay back the difference.
  function design(game, price, base, job, parts = PARTS) {
    const n = Math.max(1, Math.round(job.ships || 1)), crew = [base, ...(job.others || [])].slice(0, n), one = { ...job, perDay: job.perDay / n };
    const fly = d => run(d, one, parts, price) || run(d, { ...one, refuel: true }, parts, price), now = fly(base); if (!now) return { now: null, best: null, options: [], table: [] };
    const nowAll = crew.map(d => (d === base ? now : fly(d))); now.keepsUp = crew.length === n && nowAll.every(r => r?.keepsUp); now.carries = nowAll.reduce((t, r) => t + (r?.canMove || 0), 0);
    // Sizes to try: an even spread, plus the exact size for each number of trips a day.
    const top = Math.max(10, one.perDay * job.maxWait), round = c => Math.min(top, Math.max(1, Math.ceil(c / (c >= 1000 ? 50 : c >= 100 ? 10 : 1) - 1e-9) * (c >= 1000 ? 50 : c >= 100 ? 10 : 1)));
    const biggest = Math.max(...crew.map(d => d.capacity)), spread = Array.from({ length: 10 }, (_, i) => top * Math.pow(0.05, 1 - (i + 1) / 10)), exact = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 5, 7].map(k => one.perDay / k).filter(c => c <= top);
    const caps = [...new Set([...spread, ...exact].map(round).concat(job.refit || base.capacity <= top ? biggest : []))].filter(c => !job.refit || c >= biggest); // a refit never gives up cargo space, as removed parts are lost
    const all = [], score = d => {
      const r = run(d, one, parts, price); if (!r?.keepsUp) return r;
      r.ships = n; r.cost *= n; r.refit = 0; for (let i = 0; i < n; i++) r.refit += crew[i] ? refitCost(crew[i], d, parts, price) : r.cost / n;
      r.extra = job.refit ? r.refit : r.cost - now.cost * n; r.perDay = r.runPerT * job.perDay; all.push(r); return r;
    };
    const cheap = (a, b) => a.extra - b.extra || a.runPerT - b.runPerT; let ref;
    const judge = () => {
      const total = r => r.extra + r.perDay * job.payback;
      ref = now.keepsUp ? { runPerT: now.runPerT, extra: 0 } : all.reduce((a, b) => (!a || total(b) < total(a) ? b : a), null);
      for (const r of all) { r.save = (ref.runPerT - r.runPerT) * job.perDay; r.more = r.extra - ref.extra; r.allowed = Math.max(0, r.save) * job.payback; r.days = r === ref || r.more <= 0 ? 0 : r.save > 0 ? r.more / r.save : Infinity; r.fits = r === ref || (r.save > 0 && r.more <= r.allowed); }
    };
    for (const emitter of game.emitters) for (const reactor of game.reactors) for (const capacity of caps) {
      const seen = new Set();
      for (let k = -1; k < 22; k++) {
        const emitters = k < 0 ? base.emitters : Math.max(1, Math.round(capacity * (1 + parts.hull / 100) / 1000 * (0.25 * Math.pow(1.16, k)) * 2));
        if (seen.has(emitters)) continue; seen.add(emitters);
        // A smaller tank is lighter, so only try a bigger one when fuel space limits the power.
        for (const tank of job.tank ? [job.tank] : [1, 2, 3]) if (score({ emitter, reactor, capacity, emitters, reactors: reactorsFor(emitter, emitters, reactor), tank, heat: job.heat || 1, rad: job.rad || 1 })?.roomy) break;
      }
    }
    judge();
    // Shielding adds weight and only saves on repairs, so it is tried on the best designs when repairs count.
    if (job.countRepairs && !(job.heat && job.rad)) {
      const top = new Set([...[...all].sort((a, b) => a.runPerT - b.runPerT).slice(0, 150), ...[...all].sort((a, b) => (b.allowed - b.more) - (a.allowed - a.more)).slice(0, 50)]);
      for (const r of top) for (const heat of job.heat ? [job.heat] : [1, 2, 3]) for (const rad of job.rad ? [job.rad] : [1, 2, 3]) if (heat !== r.d.heat || rad !== r.d.rad) score({ ...r.d, heat, rad });
      judge();
    }
    const near = (a, b) => a.runPerT - b.runPerT || b.d.capacity - a.d.capacity || a.cost - b.cost;
    const fits = all.filter(r => r.fits).sort(near), best = fits[0] || null, pick = [], used = new Set();
    for (const r of fits) { const k = r.d.emitter.type + '/' + r.d.reactor.type; if (!used.has(k)) { used.add(k); pick.push(r); } }
    const value = [...fits].sort((a, b) => (b.allowed - b.more) - (a.allowed - a.more))[0] || null;
    const paying = all.filter(r => r.save > 0).sort((a, b) => a.days - b.days)[0] || null;
    // From the cheapest ship to the least fuel: each step costs more and burns less.
    const front = []; for (const r of [...all].sort(cheap)) if (!front.length || r.runPerT < front.at(-1).runPerT - 1e-9) front.push(r);
    const table = []; for (const r of front) if (r === best || r === front[0] || r === front.at(-1) || r.runPerT < table.at(-1).runPerT * 0.8) table.push(r);
    return { now, best, value, table, fresh: !now.keepsUp, options: pick.slice(0, 5), nearest: paying, leastFuel: front.at(-1) || null };
  }
  // What the player's own ships can carry between a base and the exchange. Ships fly full both
  // ways and wait for the next time the player can dispatch them.
  // `share` is the part of the ships' time this base gets. Cost counts fuel and ship repairs.
  function fleet(ships, { distance, interval = 1, sleep = 0, boost = 1, share = 1 }, parts, price) {
    if (!(distance > 0)) return { perDay: Infinity, plan: () => ({ cost: 0, ships: [] }) };
    const kit = price(KIT) || 0, all = [];
    for (const d of ships) {
      const s = { ...d, emptyWeight: d.empty || emptyWeight(d, parts), condition: d.condition ?? 1, boost }, fuel = price(d.reactor.fuelId); if (fuel == null) continue;
      const tank = tankSize(d);
      const points = POWERS.map(p => ({ p, ...GT.flight(s, d.capacity, distance, p) })).filter(f => f.fuel <= tank && isFinite(f.hours)).map(f => {
        const trips = legsPerDay(f.hours, interval, sleep) / 2 * share;
        return { ship: d, power: f.p, leg: f.hours, trips, perDay: trips * d.capacity, cost: trips * 2 * (f.fuel * fuel + f.hours * 0.004 * (1 - damageCut(d)) * Math.ceil(s.emptyWeight / 10) * kit) };
      });
      // Keep the points where more cargo a day comes at the lowest extra cost.
      let at = { perDay: 0, cost: 0 };
      for (;;) {
        const next = points.filter(q => q.perDay > at.perDay + 1e-9).map(q => ({ q, slope: (q.cost - at.cost) / (q.perDay - at.perDay) })).sort((a, b) => a.slope - b.slope || b.q.perDay - a.q.perDay)[0];
        if (!next) break; all.push({ from: at, to: next.q, slope: next.slope }); at = next.q;
      }
    }
    if (!all.length) return null;
    all.sort((a, b) => a.slope - b.slope);
    const perDay = all.reduce((t, e) => t + e.to.perDay - e.from.perDay, 0);
    return { perDay, plan(need) {
      let left = need, cost = 0; const use = new Map();
      for (const e of all) { if (left <= 1e-9) break; const room = e.to.perDay - e.from.perDay, f = Math.min(1, left / room); cost += f * (e.to.cost - e.from.cost); left -= f * room; use.set(e.to.ship, { ...e.to, carries: e.from.perDay + f * room }); }
      return { cost, ships: [...use.values()] };
    } };
  }
  root.GTDesign = { fleet, tripsPerDay, legsPerDay, PURPOSES, PARTS, run, design, emptyWeight, hullFrom, partList, tankSize, damageCut, refitCost, buildCost, reactorsFor };
})(typeof window === 'undefined' ? globalThis : window);
