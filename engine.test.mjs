import './engine.js'; import './plots.js'; import assert from 'node:assert/strict'; import test from 'node:test';
const day = (p, q) => Array.from({ length: 7 }, (_, i) => ['2026-12-' + (20 + i), p, q, 100]);
const M = (id, p, q, o = [[p, 1000, 0]]) => ({ id, c: o[0][0], a: p, o, h: day(p, q) });
const game = { materials: [1, 2, 3, 4].map(id => ({ id, n: 'M' + id, w: 1 })),
  recipes: [{ id: 1, b: 1, ty: 2, t: 60, in: [[1, 2]], out: [2, 1] }, { id: 2, b: 2, ty: 1, t: 60, in: [], out: [1, 1] }],
  buildings: [{ id: 1, n: 'Plant', cm: [[4, 10]], wn: [100, 0, 0, 0], wh: [0, 0, 0, 0], sp: 2, tier: 1 }, { id: 2, n: 'Mine', cm: [[4, 4]], wn: [50, 0, 0, 0], wh: [0, 0, 0, 0], sp: 4, tier: 1 }, { id: 3, n: 'Home', cm: [[4, 2]], wn: [0, 0, 0, 0], wh: [100, 0, 0, 0], sp: 1, tier: 1 }],
  workers: [{ ty: 1, cons: [[3, 10, 1]] }], planets: [{ id: 9, n: 'P', mats: [[1, 200]], fert: 0, tier: 1 }] };
const market = { mats: [M(1, 100, 1e4), M(2, 1000, 1000), M(3, 500, 1e4), M(4, 2000, 1e4)] };
test('production profit by hand', () => {
  const p = GT.model(game, market, { tech: { 2: 2 } }).produce.find(x => x.id === 1);
  // 26.4 cycles; revenue 26400; inputs 5280; food 100/1000*10*500=500; repair 20000/40=500
  assert.ok(Math.abs(p.units - 26.4) < 1e-9); assert.ok(Math.abs(p.profit - (26400 - 5280 - 500 - 500)) < 1e-6); assert.equal(p.capital, 24000);
});
test('extraction uses abundance', () => assert.equal(GT.model(game, market).produce.find(x => x.id === 2).units, 48));
test('plan respects cash, plots and market share', () => {
  const m = GT.model(game, market), r = m.plan(200000, 6);
  assert.ok(r.cost <= 200000 && r.plots <= 6 && r.profit > 0);
  for (const { p, k } of r.items) assert.ok(p.units * k <= p.volume * .25);
});
test('trade walks the order book and stops at the Fed price', () => {
  const mk = { mats: [M(1, 100, 50, [[80, 30, 0], [90, 100, 0], [96, 5, 0]])] };
  let t = GT.model(game, mk).trades().buy[0]; assert.equal(t.qty, 50); assert.equal(t.gain, 30 * 20 + 20 * 10);
  mk.mats[0].o = [[80, 30, 0], [85, 1e6, 1]]; t = GT.model(game, mk).trades().buy[0]; assert.equal(t.fair, 85); assert.equal(t.qty, 0 + 0 + (80 <= 85 * .95 ? 30 : 0));
});
test('flight matches the wiki formulas', () => {
  const s = { emptyWeight: 500, emitters: 4, reactors: 1, emitter: { acceleration: 10, maxSpeed: 20 }, reactor: { fuelConsumption: 7 }, capacity: 1500 };
  const f = GT.flight(s, 1500, 100, .5); // ratio 1: ta 2h, da 20, cruise 80/20=4 -> 6h /4
  assert.equal(f.hours, 1.5); assert.ok(Math.abs(f.fuel - 7 / .7 * 6) < 1e-9);
  const h = GT.haul(s, { total: 3000, distance: 100, limit: 6 }); assert.ok(h.best.hours <= 6 && h.best.fuel >= h.cheapest.fuel && h.best.fuel <= h.fastest.fuel);
});
await import('./company.js');
test('company advice: switch, idle, stock run-out', () => {
  const g = structuredClone(game); g.recipes.push({ id: 3, b: 1, ty: 2, t: 60, in: [], out: [3, 4] });
  const base = { id: 1, name: 'B', planetId: 9, warehouseId: 5, buildingSlots: [{ id: 1, status: 2, building: { type: 1, level: 2, cond: .5, task: { rId: 3 } } }, { id: 2, status: 2, building: { type: 1, level: 1, cond: 1, task: null } }, { id: 3, status: 1 }],
    workforce: { workersNeeded: [300], workersCount: [300], workersSatisfaction: [1], consumptionMaterials: [{ matId: 3, rate: 10 }] } };
  const a = GTCompany.analyse(g, market, { tech: {} }, [base], [{ id: 5, type: 1, mats: [{ id: 1, am: 48 }] }]), b = a.bases[0];
  const p = GT.model(g, market, { planet: 9 }).produce, x3 = p.find(q => q.id === 3);
  assert.equal(b.ship, null); const run = b.lines.find(l => l.busy), idle = b.lines.find(l => !l.busy);
  assert.equal(b.free, 1); assert.ok(Math.abs(run.eff - .7) < 1e-9);
  assert.ok(Math.abs(run.profit - ((x3.revenue - x3.supplies - x3.repair) * .7 - x3.wages) * 2) < 1e-6);
  assert.equal(idle.profit, -500); assert.ok(b.gain > 0 && b.types.find(t => t.type.id === 1).best.gain > 0); assert.equal(a.worth, 4800);
});

await import('./design.js');
test('ship design keeps to the payback rule', () => {
  const E = (type, a, v, w, d, cost) => ({ type, acceleration: a, maxSpeed: v, weight: w, energyDraw: d, cost, name: 'E' + type }), R = (type, w, e, f, c, fuelId, cost) => ({ type, weight: w, energy: e, fuelConsumption: f, fuelCapacity: c, fuelId, cost, name: 'R' + type });
  const g = { emitters: [E(1, .25, 1, 30, 10, 109), E(6, .35, 3, 40, 10, 160)], reactors: [R(1, 15, 10, .325, 40, 110, 101)] }, P = { 110: 13000, 101: 2150000, 109: 3000000, 160: 6700000, 105: 1050000, 104: 445000, 113: 500000 };
  const base = { emitter: g.emitters[0], reactor: g.reactors[0], emitters: 2, reactors: 2, capacity: 400 }, job = { distance: 40, perDay: 1000, backLoad: 0, maxWait: 3, payback: 7 };
  Object.assign(P, { 103: 1350000, 106: 980000, 108: 41500, 118: 2600000 });
  assert.equal(GTDesign.emptyWeight(base, GTDesign.PARTS), 221); assert.equal(GTDesign.hullFrom(base, 221), 25);
  assert.equal(GTDesign.refitCost(base, base, GTDesign.PARTS, i => P[i]), 0);
  for (const payback of [1, 7, 60]) { const o = GTDesign.design(g, i => P[i], base, { ...job, payback });
    for (const x of [o.best, ...o.options]) { assert.ok(x.extra <= x.save * payback && x.trips * x.d.capacity >= 1000 - 1e-6 && x.d.capacity <= 3000); assert.ok(x.runPerT >= o.best.runPerT); } }
  const a = GTDesign.design(g, i => P[i], base, job), b = GTDesign.design(g, i => P[i], base, { ...job, payback: 60 }); assert.ok(b.best.runPerT <= a.best.runPerT);
});
test('full power runs every reactor at 20% efficiency, as the game shows', () => { for (const type of [1, 2, 3]) {
  const s = { emptyWeight: 1, emitters: 1, reactors: 1, emitter: { acceleration: 1, maxSpeed: 9 }, reactor: { type, fuelConsumption: 1 } }, a = GT.flight(s, 0, 9, 1), b = GT.flight(s, 0, 9, .5);
  assert.ok(Math.abs(a.eff - .2) < 1e-9 && Math.abs(a.fuel / b.fuel - .7 / .2) < 1e-9); } });

const flat = (perDay, rate) => ({ perDay, plan: n => ({ cost: n * rate, ships: [] }) }), near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} vs ${b}`);
const B = (rId, type, level) => ({ status: 2, building: { type, level, cond: 1, task: rId && { rId } } });
const wf = (n, mats = []) => ({ workersNeeded: [n], workersCount: [n], workersSatisfaction: [1], consumptionMaterials: mats });
const adds = l => near(l.sales - l.inputs.reduce((t, i) => t + i.cost, 0) - l.wages - l.repair - l.shipOut - l.shipIn, l.profit);
test('shipping: own supply is not shipped, sums add up', () => {
  // plant makes 24 of M2 from 48 of M1; the mine makes exactly 48 of M1, so only M2 leaves
  const a = GTCompany.analyse(game, market, { tech: {} }, [{ id: 1, planetId: 9, buildingSlots: [B(1, 1, 1), B(2, 2, 1)], workforce: wf(150) }], [], () => flat(1e6, 10)).bases[0];
  near(a.day.outT, 24); near(a.day.inT, 0); near(a.day.rate, 10); const plant = a.lines.find(l => l.now.id === 1), mine = a.lines.find(l => l.now.id === 2);
  near(plant.sum.shipOut, 240); near(plant.sum.inputs[0].tons, 0); near(mine.sum.outTons, 0); adds(plant.sum); adds(mine.sum);
});
test('worker supplies take ship space first, then inputs limit production', () => {
  // plant alone needs 48 t of M1 a day; workers need 10 t of M3; ships bring 34 t
  const base = { id: 1, planetId: 9, buildingSlots: [B(1, 1, 1)], workforce: wf(100, [{ matId: 3, rate: 10 }]) }, run = K => GTCompany.analyse(game, market, { tech: {} }, [base], [], () => flat(K, 1)).bases[0];
  const a = run(34); near(a.lines[0].ship, .5); near(a.day.supT, 10); near(a.day.inT, 34); near(a.lines[0].sum.units, 12); near(a.lines[0].sum.wages, 500); adds(a.lines[0].sum);
  near(run(1000).lines[0].ship, 1); near(run(5).lines[0].ship, 0);
});
test('goods that cannot leave are not made', () => {
  const a = GTCompany.analyse(game, market, { tech: {} }, [{ id: 1, planetId: 9, buildingSlots: [B(2, 2, 2)], workforce: wf(100) }], [], () => flat(24, 1)).bases[0]; // could make 96 t
  near(a.lines[0].ship, .25); near(a.day.outT, 24); adds(a.lines[0].sum);
});
test('a short local supply also slows what depends on it', () => {
  const g = structuredClone(game); g.recipes.push({ id: 4, b: 2, ty: 2, t: 60, in: [[4, 1]], out: [1, 2] }); // makes M1 from shipped M4
  const a = GTCompany.analyse(g, market, { tech: {} }, [{ id: 1, planetId: 9, buildingSlots: [B(4, 2, 1), B(1, 1, 1)], workforce: wf(150) }], [], () => flat(12, 1)).bases[0], up = a.lines.find(l => l.now.id === 4), down = a.lines.find(l => l.now.id === 1);
  assert.ok(up.ship < 1 && down.ship < 1 && a.day.inT <= 12 + 1e-6 && a.day.outT <= 12 + 1e-6); near(down.sum.inputs[0].q, 48 * down.ship);
});
test('dispatch interval and sleep', () => {
  const L = GTDesign.legsPerDay; near(L(1.33, 1, 0), 12); near(L(2, 1, 0), 12); near(L(1.33, 1, 10), 7); near(L(5, 1, 10), 3); near(L(30, 1, 10), 3 / 4); near(L(14, 1, 10), 1); near(L(.2, 1, 10), 14);
});
test('fleet uses the cheapest ships first and its cost is never above any single choice', () => {
  const e = { acceleration: .25, maxSpeed: 1, weight: 30, energyDraw: 10, type: 1, cost: 2 }, q = { type: 1, weight: 15, energy: 10, fuelConsumption: .325, fuelCapacity: 400, fuelId: 1, cost: 2 }, d = (name, capacity, n) => ({ name, capacity, emitters: n, reactors: n, emitter: e, reactor: q }), price = () => 1000;
  const f = (ships, o = {}) => GTDesign.fleet(ships, { distance: 40, interval: 1, sleep: 10, ...o }, GTDesign.PARTS, price), A = d('A', 400, 2), C = d('C', 400, 6), both = f([A, C]);
  near(both.perDay, f([A]).perDay + f([C]).perDay); near(f([A], { share: .5 }).perDay, f([A]).perDay / 2);
  assert.ok(both.plan(50).cost <= Math.min(f([A]).plan(50).cost, f([C]).plan(50).cost) + 1e-6); assert.equal(both.plan(50).ships.length, 1); assert.equal(both.plan(both.perDay).ships.length, 2);
  assert.ok(f([A], { sleep: 0 }).perDay > f([A]).perDay); assert.equal(f([]), null);
  let last = 0; for (let n = 0; n <= 10; n++) { const c = both.plan(both.perDay * n / 10).cost; assert.ok(c >= last); last = c; }
});

test('limits hold for many mixes, and every sum adds up', () => {
  const g = structuredClone(game); g.recipes.push({ id: 4, b: 2, ty: 2, t: 60, in: [[4, 1]], out: [1, 2] });
  const works = [[B(2, 2, 3), B(1, 1, 2)], [B(4, 2, 1), B(1, 1, 3)], [B(2, 2, 1), B(1, 1, 1), B(1, 1, 1)], [B(4, 2, 5), B(0, 1, 1), B(1, 1, 1)]];
  for (const buildingSlots of works) { let last = -1; for (const K of [0, 3, 8, 20, 40, 90, 200, 1e6]) {
    const a = GTCompany.analyse(g, market, { tech: {} }, [{ id: 1, planetId: 9, buildingSlots, workforce: wf(300, [{ matId: 3, rate: 6 }]) }], [], () => flat(K, 2)).bases[0], d = a.day;
    assert.ok(d.outT <= K + 1e-5 && d.inT <= K + 1e-5, `K ${K}: out ${d.outT} in ${d.inT}`); a.lines.forEach(l => { adds(l.sum); assert.ok(l.ship >= 0 && l.ship <= 1 + 1e-9); });
    near(d.lines.reduce((t, l) => t + l.shipOut + l.shipIn, 0), d.trip.cost); assert.ok(d.outT >= last - 1e-5); last = d.outT;
  } }
});

test('designs respect the hours you can send ships', () => {
  const T = GTDesign.tripsPerDay; near(T(3, 5, 1, 0), 3); near(T(3, 5, 1, 10), 2); near(T(2.2, 1.1, 1, 10), 3); near(T(6, 6, 1, 10), 1.5); near(T(.4, .4, .5, 10), 14); near(T(3, 3, 5, 10), 1.5);
  const e = { type: 1, acceleration: .25, maxSpeed: 1, weight: 30, energyDraw: 10, cost: 2 }, q = { type: 1, weight: 15, energy: 10, fuelConsumption: .325, fuelCapacity: 400, fuelId: 1, cost: 2 }, d = { emitter: e, reactor: q, emitters: 3, reactors: 3, capacity: 400 };
  const f = o => GTDesign.run(d, { distance: 40, perDay: 400, backLoad: 1, interval: 1, sleep: 0, ...o }, GTDesign.PARTS, () => 1000), free = f({}), asleep = f({ sleep: 10 });
  assert.ok(free.keepsUp && asleep.keepsUp && asleep.fuel >= free.fuel && asleep.trips >= asleep.needs - 1e-9); near(asleep.canMove, asleep.trips * 400); assert.ok(f({ sleep: 23 }).trips <= 1);
  near(free.out.eff, 1.2 - free.out.p);
});
test('the ship builder figures shown in the game match the API times the server speed', () => {
  const api = [[.25, 1], [.85, 1.4], [.3, 2.5], [.4, 5], [1.05, 1.65], [.35, 3], [.45, 12]], game = [[4, 4], [13.6, 5.6], [4.8, 10], [6.4, 20], [16.8, 6.6], [5.6, 12], [7.2, 48]];
  api.forEach(([a, v], i) => { near(a * 16, game[i][0]); near(v * 4, game[i][1]); });
  // so flying a full-power-ratio ship on the game's figures gives our time: 4 ly at 4 ly/h with 4 ly/h² takes 1.5 h
  near(GT.flight({ emptyWeight: 500, emitters: 2, reactors: 2, emitter: { acceleration: .25, maxSpeed: 1 }, reactor: { type: 1, fuelConsumption: 1 } }, 500, 4, .5).hours, 1.5);
});

test('matches 14 ship builder pages from the game', () => {
  const basic = { type: 1, acceleration: .25, maxSpeed: 1, weight: 30, energyDraw: 10, cost: 109 }, long = { type: 7, acceleration: .45, maxSpeed: 12, weight: 40, energyDraw: 15, cost: 160 };
  const reactor = { type: 1, weight: 15, energy: 10, fuelConsumption: .325, fuelCapacity: 40, tanks: 1, cost: 101 }, fission = { type: 2, weight: 50, energy: 50, fuelConsumption: .1, fuelCapacity: 15, tanks: 4, cost: 133 }, anti = { type: 3, weight: 200, energy: 250, fuelConsumption: .05, fuelCapacity: 10, tanks: 14, cost: 150 }, LY = [5, 10, 20, 35, 60];
  const small = { 101: 2, 109: 2, 103: 4, 106: 4, 105: 5, 104: 13, 108: 13, 118: 1 };
  const pages = [
    { emitter: basic, capacity: 500, power: .3, reactors: 2, empty: 246, ratio: .8, parts: small, times: ['2:03', '3:28', '6:19', '10:34', '17:40'], fuel: [4.6, 8, 14.9, 25.2, 42.4] },
    { emitter: basic, capacity: 500, power: 1, reactors: 2, empty: 246, ratio: 2.68, parts: small, times: ['1:13', '2:13', '4:13', '7:13', '12:12'], fuel: [20.6, 36, 66.9, 113.3, 190.6] },
    { emitter: long, capacity: 500, power: .3, reactors: 3, empty: 286, ratio: .76, parts: { 101: 3, 160: 2, 103: 4, 106: 6, 105: 5, 104: 15, 108: 15, 118: 1 }, times: ['1:28', '2:05', '2:57', '3:55', '5:08'], fuel: [4.5, 6.4, 9.1, 12, 15.7] },
    { emitter: basic, capacity: 1000, power: .3, reactors: 2, empty: 371, ratio: .44, parts: { 101: 2, 109: 2, 103: 5, 106: 4, 105: 10, 104: 19, 108: 19, 118: 2 }, times: ['3:26', '5:49', '10:33', '17:40', '29'], fuel: [6.4, 10.9, 19.7, 33, 55] },
    { emitter: basic, capacity: 2000, power: .3, reactors: 2, empty: 621, ratio: .23, parts: { 101: 2, 109: 2, 103: 9, 106: 4, 105: 20, 104: 32, 108: 32, 118: 3 }, times: ['6:07', '10:28', '19:11', '32', '54'], fuel: [11.2, 19, 34.5, 57.9, 96.7] },
 // tank sizes, shielding and antimatter
    ...[
      [{ tank: 3 }, 251, { 106: 6 }, ['2:04', '3:29', '6:21', '10:37', '17:46'], [4.6, 8, 14.9, 25.2, 42.4], 120, 0],
      [{ tank: 1 }, 240, { 106: 2, 104: 12, 108: 12 }, ['2:02', '3:27', '6:16', '10:31', '17:34'], [4.6, 8, 14.8, 25.1, 42.3], 40, 0],
      [{ heat: 2 }, 249, { 111: 2 }, ['2:03', '3:29', '6:20', '10:36', '17:44'], [4.6, 8, 14.9, 25.2, 42.4], 80, .1],
      [{ rad: 2 }, 249, { 81: 2 }, ['2:03', '3:29', '6:20', '10:36', '17:44'], [4.6, 8, 14.9, 25.2, 42.4], 80, .1],
      [{ heat: 3 }, 263, { 104: 14, 108: 14, 111: 4 }, ['2:05', '3:32', '6:25', '10:45', '17:58'], [4.6, 8.1, 15, 25.3, 42.6], 80, .2],
      [{ rad: 3 }, 263, { 104: 14, 108: 14, 81: 4 }, ['2:05', '3:32', '6:25', '10:45', '17:58'], [4.6, 8.1, 15, 25.3, 42.6], 80, .2],
      [{ heat: 3, rad: 3 }, 281, { 104: 15, 108: 15, 111: 4, 81: 4 }, ['2:08', '3:36', '6:32', '10:57', '18:18'], [4.6, 8.1, 15, 25.4, 42.8], 80, .4],
    ].map(([extra, empty, parts, times, fuel, tank, cut]) => ({ emitter: basic, capacity: 500, power: .3, reactors: 2, empty, extra, parts: { ...small, ...parts }, times, fuel, tank, cut })),
    { emitter: basic, reactor: anti, capacity: 500, power: .3, reactors: 1, empty: 475, ratio: .62, parts: { 150: 1, 109: 2, 103: 7, 106: 28, 105: 5, 104: 24, 108: 24, 118: 2 }, times: ['2:34', '4:19', '7:50', '13:06', '21:54'], fuel: [.4, .7, 1.2, 2, 3.4], tank: 10, cut: 0 },
    // 80 of 100 reactor energy used: the spare energy does not change the fuel
    { emitter: basic, emitters: 8, reactor: fission, capacity: 5000, power: .3, reactors: 2, empty: 1645, ratio: .36, parts: { 133: 2, 109: 8, 103: 22, 106: 16, 105: 50, 137: 21, 19: 21, 118: 6 }, times: ['4:04', '6:54', '12:34', '21:03', '35'], fuel: [2.3, 3.9, 7.1, 11.9, 19.8] },
  ];
  for (const p of pages) {
    const n = p.emitters || 2, r = p.reactor || reactor, d = { capacity: p.capacity, emitters: n, emitter: p.emitter, reactor: r, reactors: GTDesign.reactorsFor(p.emitter, n, r), ...p.extra };
    assert.equal(d.reactors, p.reactors); assert.equal(Math.round(GTDesign.emptyWeight(d, GTDesign.PARTS)), p.empty);
    if (p.tank) { assert.equal(GTDesign.tankSize(d), p.tank); near(GTDesign.damageCut(d), p.cut); }
    assert.deepEqual(Object.fromEntries(GTDesign.partList(d, GTDesign.PARTS)), p.parts);
    LY.forEach((ly, i) => {
      const f = GT.flight({ ...d, emptyWeight: GTDesign.emptyWeight(d, GTDesign.PARTS) }, p.capacity, ly, p.power), min = Math.floor(f.hours * 60 + 1e-6), [h, m] = p.times[i].split(':').map(Number);
      if (m == null) assert.equal(Math.floor(min / 60), h); else assert.equal(min, h * 60 + m, `${p.capacity} t ${p.power} ${ly} ly`);
      assert.ok(Math.abs(f.fuel - p.fuel[i]) <= .0501, `fuel ${f.fuel} vs ${p.fuel[i]}`); near(f.eff, 1.2 - p.power); if (p.ratio) assert.ok(Math.abs(f.ratio - p.ratio) <= .0051);
    });
  }
});

test('refits count new parts only and still meet the payback rule', () => {
  const E = (type, a, v, w, cost) => ({ type, acceleration: a, maxSpeed: v, weight: w, energyDraw: 10, cost }), R = { type: 1, weight: 15, energy: 10, fuelConsumption: .325, fuelCapacity: 40, tanks: 1, fuelId: 110, cost: 101 };
  const g = { emitters: [E(1, .25, 1, 30, 109), E(6, .35, 3, 40, 160)], reactors: [R] }, P = { 110: 13000, 101: 2150000, 109: 3000000, 160: 6700000, 105: 1050000, 104: 445000, 113: 500000, 103: 1350000, 106: 980000, 108: 41500, 118: 2600000 };
  const base = { emitter: g.emitters[0], reactor: R, emitters: 2, reactors: 2, capacity: 400 }, o = GTDesign.design(g, i => P[i], base, { distance: 40, perDay: 200, backLoad: 1, maxWait: 3, payback: 60, interval: 1, sleep: 10, refit: true });
  assert.ok(o.best && o.best.extra === o.best.refit && o.best.refit <= o.best.save * 60); assert.equal(GTDesign.refitCost(base, { ...base, emitter: g.emitters[1] }, GTDesign.PARTS, i => P[i]), 2 * 6700000 + 445000 + 41500 + 1350000);
});

test('daily cargo is the full need, whatever the ships can carry', () => {
  const base = { id: 1, planetId: 9, buildingSlots: [B(2, 2, 2), B(1, 1, 1), B(0, 1, 1)], workforce: wf(300, [{ matId: 3, rate: 6 }]) }, run = f => GTCompany.analyse(game, market, { tech: {} }, [base], [], f).bases[0];
  const free = run(() => null), short = run(() => flat(3, 1)), n = free.need, sum = l => l.reduce((t, x) => t + x.tons, 0);
  assert.ok(n.inT > 3 && short.day.inT <= 3 + 1e-6); near(short.need.inT, n.inT); near(short.need.outT, n.outT); near(free.day.inT, n.inT); near(free.day.outT, n.outT);
  near(sum(n.coming), n.inT); near(sum(n.leaving), n.outT); near(n.supT + n.ingT, n.inT); near(n.busiest, Math.max(n.inT, n.outT)); assert.equal(n.idle, 1); assert.equal(n.unknown, 0);
  // Two buildings feeding each other bring in less than the same buildings apart.
  const apart = [[B(2, 2, 2)], [B(1, 1, 1)]].map(buildingSlots => GTCompany.analyse(game, market, { tech: {} }, [{ ...base, buildingSlots, workforce: wf(300) }], []).bases[0].need.inT), joined = GTCompany.analyse(game, market, { tech: {} }, [{ ...base, workforce: wf(300) }], []).bases[0].need.inT;
  assert.ok(joined < apart[0] + apart[1]);
});

test('designs pick a tank that lasts the round trip, and shielding only when repairs count', () => {
  const g = { emitters: [{ type: 1, acceleration: .25, maxSpeed: 1, weight: 30, energyDraw: 10, cost: 109 }], reactors: [{ type: 1, weight: 15, energy: 10, fuelConsumption: .325, fuelCapacity: 40, tanks: 1, fuelId: 110, cost: 101 }] };
  const base = { emitter: g.emitters[0], reactor: g.reactors[0], emitters: 2, reactors: 2, capacity: 500 }, job = { distance: 20, perDay: 300, backLoad: 1, maxWait: 3, payback: 1000, interval: 1, sleep: 10, refit: true };
  const cheapKit = id => ({ 110: 10000, 113: 1000 }[id] ?? 1000), dearKit = id => ({ 110: 10000, 113: 50000000 }[id] ?? 1000), D = (o, p = cheapKit) => GTDesign.design(g, p, base, { ...job, ...o });
  for (const o of [{}, { distance: 60 }, { perDay: 900 }]) { const r = D(o); for (const x of [r.best, ...r.options].filter(Boolean)) assert.ok(x.fuel <= x.tank && x.d.heat === 1 && x.d.rad === 1); }
  assert.equal(D({ distance: 8 }).best.d.tank, 1); assert.equal(D({}).best.d.tank, 2); assert.equal(D({ tank: 3 }).best.d.tank, 3); assert.equal(D({ heat: 2 }).best.d.heat, 2);
  const s = D({ countRepairs: true }, dearKit).best; assert.ok(s.d.heat === 3 && s.d.rad === 3); // repairs dear enough to be worth shielding
});

test('new company bonus follows the game schedule', () => {
  const t0 = '2026-12-20T00:00:00Z', at = h => GT.startBonus(t0, Date.parse(t0) + h * 36e5);
  assert.deepEqual([1, 5, 13, 37, 97, 239, 241, 335, 337].map(h => at(h).mul), [5, 4, 3, 2, 1.5, 1.5, 1.2, 1.2, 1]);
  assert.equal(at(100).next, 1.2); assert.equal(at(100).until, Date.parse(t0) + 240 * 36e5); assert.equal(GT.startBonus(undefined).mul, 1);
  assert.deepEqual(GT.perkSpeed([{ id: 4, lvl: 3 }, { id: 21, lvl: 1 }]), { add: .06, mul: .85 }); assert.deepEqual(GT.perkSpeed(null), { add: 0, mul: 1 });
});

test('daily cargo matches the Daily Production page of a real base at 1.5 times speed', () => {
  // Levels are chosen to give the output shown; the other figures must then follow. [id, output, inputs, output level-speed]
  const N = { ore: 1, iron: 2, concrete: 3, oxygen: 7, silica: 8, hydrogen: 24, poly: 25, carbon: 31, limestone: 34, wood: 48, data: 64, office: 66 }, W = { ore: 1, iron: 1.5, concrete: .35, oxygen: .5, silica: .8, hydrogen: .3, poly: .035, carbon: .75, limestone: 1, wood: .65, data: .1, office: .2 };
  const works = [['concrete', 12, { limestone: 4, silica: 4 }, 10361], ['poly', 50, { carbon: 2, hydrogen: 4 }, 5538], ['office', 10, { wood: 2, poly: 10 }, 1182], ['iron', 3, { ore: 5, oxygen: 4 }, 354.6], ['limestone', 10, {}, 354], ['data', 1, { iron: 1, concrete: 5, office: 4 }, 15]]
    .map(([k, n, i, units]) => ({ t: {}, level: 1, eff: 1, busy: true, p: { units, repair: 0, r: { out: [N[k], n], in: Object.entries(i).map(([a, q]) => [N[a], q]) } } }));
  const mat = new Map(Object.keys(N).map(k => [N[k], { id: N[k], n: k, w: W[k] }])), m = { mat, supplyTons: () => 0, wages: () => 0, price: () => 1 };
  const c = GTCompany.cargo(m, works, new Map()), inn = Object.fromEntries(c.coming.map(x => [x.mat.n, x.ingredients])), out = Object.fromEntries(c.leaving.map(x => [x.mat.n, x.q]));
  const shown = [[inn, { silica: 3453, limestone: 3099, ore: 591, oxygen: 473, hydrogen: 443, wood: 236, carbon: 222 }], [out, { concrete: 10286, poly: 4356, office: 1122, iron: 340, data: 15 }]];
  for (const [got, want] of shown) { assert.deepEqual(Object.keys(got).sort(), Object.keys(want).sort()); for (const k in want) assert.ok(Math.abs(got[k] - want[k]) <= 1, `${k} ${got[k]} vs ${want[k]}`); }
  assert.ok(Math.abs(c.inT - 7141.7) < 2 && Math.abs(c.outT - 4487) < 3, `${c.inT} ${c.outT}`);
});

test('the bonus speeds up buildings but not worker supplies, and ends', () => {
  const base = { id: 1, planetId: 9, buildingSlots: [B(2, 2, 2)], workforce: wf(100, [{ matId: 3, rate: 6 }]) }, run = s => GTCompany.analyse(game, market, { tech: {}, ...s }, [base], []).bases[0];
  const slow = run({}), fast = run({ bonus: 1.5, start: 1.5 }); assert.equal(slow.later, null);
  near(fast.need.ingT, slow.need.ingT * 1.5); near(fast.need.supT, slow.need.supT); near(fast.later.inT, slow.need.inT); near(fast.later.outT, slow.need.outT);
});

test('when the current ship cannot do the job, no dearer design would pay back in time', () => {
  const E = (type, a, v, w, cost) => ({ type, acceleration: a, maxSpeed: v, weight: w, energyDraw: 10, cost }), g = { emitters: [E(1, .25, 1, 30, 109), E(5, 1.05, 1.65, 40, 160)], reactors: [{ type: 1, weight: 15, energy: 10, fuelConsumption: .325, fuelCapacity: 40, tanks: 1, fuelId: 110, cost: 101 }] };
  const P = { 110: 13000, 101: 2150000, 109: 3000000, 160: 6700000, 105: 1050000, 104: 445000, 113: 500000, 103: 1350000, 106: 980000, 108: 41500, 118: 2600000, 137: 1300000, 19: 150000 }, base = { emitter: g.emitters[0], reactor: g.reactors[0], emitters: 2, reactors: 2, capacity: 400 };
  const D = o => GTDesign.design(g, i => P[i], base, { distance: 12, perDay: 7200, backLoad: 1, maxWait: 3, payback: 7, interval: 1, sleep: 10, refit: true, others: [base], ...o });
  let last = Infinity;
  for (const payback of [1, 7, 30, 90]) {
    const o = D({ payback }), b = o.best; assert.ok(o.fresh && b && o.table.includes(b));
    for (const x of o.table) assert.ok(x.extra + x.perDay * payback >= b.extra + b.perDay * payback - 1e-3);
    assert.ok(b.runPerT <= last + 1e-9); last = b.runPerT; // more patience never burns more fuel
    o.table.reduce((a, c) => { assert.ok(c.extra >= a.extra && c.runPerT < a.runPerT); return c; });
  }
  const one = D({}).best, two = D({ ships: 2 }).best; assert.equal(two.ships, 2); assert.ok(two.canMove * 2 >= 7200 - 1e-6 && one.canMove >= 7200 - 1e-6);
  near(two.refit, 2 * GTDesign.refitCost(base, two.d, GTDesign.PARTS, i => P[i])); assert.ok(!D({ perDay: 100 }).fresh);
});

test('orders share the buildings as the queue does in the game', () => {
  const P = (id, t) => ({ id, speed: 1.5, r: { t } }), A = P(1, 45), K = P(2, 105), C = P(3, 60), levels = [3, 3, 2, 2, 2, 2, 2], eff = [1, .99, 1, 1, .98, 1, 1];
  for (const list of [[A, K], [A, A, K, K], [A, K, K, K], [A, A, A, K], [A, K, C, C], [K]]) {
    // a free building takes the first order, which then moves to the back
    const queue = [...list], busy = levels.map((l, i) => ({ l, e: eff[i], at: i })), time = new Map(), end = 60 * 1440;
    for (;;) { const b = busy.reduce((a, c) => (c.at < a.at ? c : a)); if (b.at >= end) break; const p = queue.shift(); queue.push(p); const d = p.r.t / p.speed / b.e; time.set(p, (time.get(p) || 0) + d * b.l * b.e); b.at += d; }
    const all = [...time.values()].reduce((a, b) => a + b, 0), got = GTCompany.poolWorks({ t: {}, level: 16, eff: 1, cond: 1 }, list);
    near(got.reduce((t, w) => t + w.level, 0), 16); for (const w of got) assert.ok(Math.abs(time.get(w.p) / all - w.share) < .02, `${w.p.id}: ${time.get(w.p) / all} vs ${w.share}`);
  }
  assert.equal(GTCompany.allMixes([1, 2], 4).length, 7); // A, B, AB, AAB, ABB, AAAB, ABBB
});

test('order advice counts the whole base and never misses a better single change', () => {
  const g = structuredClone(game); g.recipes.push({ id: 4, b: 2, ty: 2, t: 30, in: [[1, 4]], out: [1, 3] }); const O = (...ids) => ids.map((rId, i) => ({ id: i, rId, amt: 65535 }));
  const run = (K, productionOrders, slots = 4) => GTCompany.analyse(g, market, { tech: {}, slots }, [{ id: 1, planetId: 9, productionOrders, buildingSlots: [B(2, 2, 3), B(4, 2, 1), B(1, 1, 2)], workforce: wf(300, [{ matId: 3, rate: 2 }]) }], [], () => flat(K, 2)).bases[0];
  for (const K of [30, 100, 1e6]) for (const orders of [O(2, 2, 4, 4, 1), O(2, 1), O(4, 4, 4, 2, 1)]) {
    const a = run(K, orders), t = a.types.find(t => t.type.id === 2); assert.equal(t.orders.length, orders.length - 1); near(t.lines.reduce((s, l) => s + l.levels, 0), 4);
    a.lines.forEach(l => adds(l.sum)); near(a.lines.reduce((s, l) => s + l.profit, 0), a.day.profit);
    for (const x of t.swaps) {
      near(x.change.goods.reduce((s, q) => s + q.money, 0) + x.change.supplies + x.change.repair + x.change.shipping, x.gain);
      near(run(K, [...O(...x.list.map(p => p.id)), ...O(1)]).day.profit - a.day.profit, x.gain); assert.ok((t.best?.gain || 0) >= x.gain - 1e-6);
    }
    assert.ok(a.plan.gain >= Math.max(0, ...a.types.map(t => t.best?.gain || 0)) - 2); assert.ok(run(K, orders, 1).types.find(t => t.type.id === 2).mixes.every(r => r.list.length === 1));
  }
  const none = run(100, undefined); assert.equal(none.types.find(t => t.type.id === 2).orders, null); // no order list: use what is being made
});

const plots = (K = null, more = {}) => GTPlots.create({ game, setup: { tech: {}, slots: 4, ...more }, models: (planet, mul) => GT.model(game, market, { tech: {}, planet, bonus: mul, festive: true }), fleetFor: () => (K ? flat(K, 2) : null) });
const plotBase = { id: 1, planetId: 9, productionOrders: [{ id: 0, rId: 1, amt: 65535 }, { id: 1, rId: 2, amt: 65535 }], buildingSlots: [B(1, 1, 1), B(2, 2, 2), { status: 2, building: { type: 3, level: 2, cond: 1 } }, { status: 1 }, { status: 3 }], workforce: { ...wf(200, [{ matId: 3, rate: 2 }]), workersHousing: [200] } };
const plotState = E => E.fromBase(plotBase, GTCompany.read(game, market, { tech: {} }, [plotBase])[0], 1, []);

test('upgrade costs follow the wiki', () => {
  near(GTPlots.growth(0), 1); near(GTPlots.growth(1), 1.17); near(GTPlots.growth(8), .8 + 1.07 ** 8); assert.ok(GTPlots.growth(9) > GTPlots.growth(8)); near(GTPlots.hqGrowth(1), 2);
  const c = plots().cost; assert.equal(c.level(game.buildings[0], 1, 1), Math.ceil(11.7) * 2000); assert.equal(c.worth(game.buildings[0], 1, 2), 20000 + 24000);
});

test('a base in plot form earns what the Mine tab says, and gains are whole-base differences', () => {
  for (const K of [null, 60, 500]) {
    const E = plots(K), S = plotState(E), day = GTCompany.analyse(game, market, { tech: {}, slots: 4 }, [plotBase], [], () => (K ? flat(K, 2) : null)).bases[0].day;
    near(E.profit(S), day.profit); const v = E.profit(S), all = E.moves(S, E.picks(9, 1).map(x => x.t), true); assert.ok(all.some(m => m.kind === 'build') && all.some(m => m.kind === 'upgrade') && all.some(m => m.kind === 'replace'));
    for (const m of all) { near(m.gain, E.profit(m.S) - v); assert.ok(E.room(m.S)[0] >= E.need(m.S)[0], `${m.kind} leaves workers without homes`); }
    near(E.profit(S), v); // trying things never changes the base itself
    const g = E.grow(S, { budget: 1e6, steps: 5 }); assert.ok(g.cost <= 1e6); near(g.list.reduce((t, m) => t + m.gain, 0), E.profit(g.S) - v);
    assert.ok(g.S.open >= 0 && g.S.debris >= 0);
  }
});

test('payback uses the bonus only while it lasts', () => {
  const E = plots(null, { phases: () => [{ mul: 1.5, days: 2 }, { mul: 1.2, days: 4 }] }), gain = k => 100 * k;
  near(E.payback(150, gain), 1); near(E.payback(300 + 120, gain), 3); near(E.payback(300 + 480 + 100, gain), 7); assert.equal(E.payback(10, () => -1), Infinity); assert.equal(E.payback(-5, gain), 0);
});

test('money is spent within the amount given, and every gain can be checked', async () => {
  const g = structuredClone(game), m = structuredClone(market); g.materials.push(...['Concrete', 'Construction Kit', 'Construction Vehicle', 'Prefab Kit', 'Amenities'].map((n, i) => ({ id: 10 + i, n, w: 1 }))); m.mats.push(...[10, 11, 12, 13, 14].map(id => M(id, 100, 1e4)));
  g.planets = [{ ...g.planets[0], x: 1, y: 0 }, { id: 5, n: 'Exchange', tier: 0, mats: [], fert: 0, x: 0, y: 0 }, { id: 11, n: 'Near', tier: 1, mats: [[1, 100]], fert: 0, x: 2, y: 0 }, { id: 12, n: 'Far', tier: 1, mats: [[1, 100]], fert: 0, x: 50, y: 0 }];
  for (const K of [null, 300]) {
    const E = GTPlots.create({ game: g, setup: { tech: {}, slots: 4 }, models: (planet, mul) => GT.model(g, m, { tech: {}, planet, bonus: mul, festive: true }), fleetFor: (p, share) => (K ? flat(K * share, 2) : null) }), S = E.fromBase(plotBase, GTCompany.read(g, m, { tech: {} }, [plotBase])[0], 1, []); let last = -1;
    for (const money of [1e4, 1e5, 4e5, 1e6]) {
      const o = await E.invest([S], { money }); for (const r of o.rows) { assert.ok(r.cost <= money + 1e-6, `${r.key} costs ${r.cost} of ${money}`); near(r.gain, (r.S ? E.together(r.after, r.S).v : E.profit(r.after[0])) - E.profit(S)); }
      const gain = o.best?.gain || 0; assert.ok(gain >= last - 1e-6, `more money earns less: ${gain} after ${last}`); last = gain; assert.ok(!o.tops.some(t => t.planet.n === 'Far' || t.planet.n === 'P'));
    }
    const one = await E.invest([S], { money: 1e6, planet: 11, goods: [1] }); assert.ok(one.rows.filter(r => r.S).every(r => r.planet.id === 11 && [...r.S.kinds.values()].every(k => k.orders.every(o => o === 2))));
    const two = await E.invest([S], { money: 1e6, planet: 11, goods: [2] }); for (const r of two.rows.filter(r => r.S)) assert.ok((E.run(r.S).out.get(1) || 0) * 100 <= .15 * (E.run(r.S).out.get(2) || 0) * 1000 + 1, 'sells mostly the chosen good');
  }
});
test('one day of dumping does not move the typical price', () => {
  const m = structuredClone(market); m.at = '2026-12-28T10:00:00Z'; m.mats[0].h[3][1] = 10; m.mats[0].a = 40; // API average dragged down
  assert.equal(GT.model(game, m).price(1), 100); assert.equal(GT.model(game, m, { day: '2026-12-23' }).price(1), 10); assert.equal(GT.model(game, m, { basis: 'now' }).price(1), 100);
});
