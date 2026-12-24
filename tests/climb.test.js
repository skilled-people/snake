/*
 * Headless check that the level can be climbed with the real physics.
 *
 * A scripted climber walks the intended route the careful way: it plants the
 * pestle, then moves its hand slowly so the rabbit is carried to where it
 * wants to be, never relying on a lucky launch. If this passes, every ledge
 * is within reach for a patient player.
 *
 * Run with: node tests/climb.test.js [-v] [--trace=<leg name>]
 */
'use strict';
const Sim = require('../js/sim.js');
const C = Sim.C;
const polys = Sim.makeLevel();
const VERBOSE = process.argv.includes('-v');
const TRACE = (process.argv.find((a) => a.startsWith('--trace=')) || '').slice(8);

const s = Sim.newState();
let time = 0;
let trace = false;
let failed = 0;

const H = () => -s.y;
const tipH = () => -s.ty;

// The hand (pointer) moves at a human pace rather than teleporting.
const HAND_SPEED = 420;
const hand = [60, 50];

// Run the sim while aim(s) supplies the wanted tip offset as [dx, dh] (dh up).
function run(aim, maxT, until) {
  const n = Math.round(maxT / C.DT);
  for (let i = 0; i < n; i++) {
    const a = aim(s);
    const mx = a[0] - hand[0], my = a[1] - hand[1], ml = Math.hypot(mx, my), cap = HAND_SPEED * C.DT;
    if (ml > cap) { hand[0] += (mx / ml) * cap; hand[1] += (my / ml) * cap; }
    else { hand[0] = a[0]; hand[1] = a[1]; }
    Sim.step(s, polys, hand[0], -hand[1]);
    time += C.DT;
    if (trace && i % 24 === 0) {
      console.log(`     body ${s.x.toFixed(0)},${H().toFixed(0)} v ${s.vx.toFixed(0)},${(-s.vy).toFixed(0)} ` +
        `tip ${s.tx.toFixed(0)},${tipH().toFixed(0)} ${s.tipContact ? 'grip' : ''}`);
    }
    if (until && until(s)) return true;
  }
  return !until;
}

// Move the free tip to a point in the world.
function tipTo(x, h, maxT) {
  return run((st) => [x - st.x, h - (-st.y)], maxT || 0.6, (st) => Math.hypot(st.tx - x, -st.ty - h) < 6);
}

// Press the tip down toward a point until it grips something.
function plant(x, h, maxT) {
  return run((st) => [x - st.x, h - (-st.y)], maxT || 0.6, (st) => st.tipContact);
}

// With the tip gripping, carry the body to (x, h) at a gentle speed.
function carry(x, h, speed) {
  speed = speed || 170;
  const x0 = s.x, h0 = H(), dist = Math.hypot(x - x0, h - h0), T = dist / speed;
  let t = 0;
  run((st) => {
    t += C.DT;
    const k = Math.min(1, t / T);
    return [st.tx - (x0 + (x - x0) * k), -st.ty - (h0 + (h - h0) * k)];
  }, T + 0.25);
  return Math.hypot(s.x - x, H() - h);
}

// Neutral pose: pestle held out level, on whichever side it already is, so it
// does not poke ledges overhead.
// A pestle caught between pegs has to be lifted out before it is swung away,
// or the swing drags the rabbit along with it.
function release() {
  if (!s.tipContact) return;
  const ox = hand[0], oh = Math.max(hand[1] + C.PEG_H + 8, 10);
  run(() => [ox, oh], 0.15);
}
// Standing right over the pestle: stand tall on it, then draw it up short
// and swing it out to whichever side has room, before the rabbit has dropped.
function hop() {
  carry(s.x, H() + 12, 90);
  const ox = hand[0], open = (sd) => !Sim.pushCircle({ x: s.x + sd * 46, y: s.y - 8 }, C.TIP_R, polys, null);
  const side = open(ox >= 0 ? 1 : -1) ? (ox >= 0 ? 1 : -1) : (ox >= 0 ? -1 : 1);
  run(() => [ox, -30], 0.05);
  run(() => [side * 46, 8], 0.2);
}
function rest(t) {
  release();
  const side = hand[0] >= 0 ? 1 : -1;
  run(() => [side * 46, 8], t || 0.5);
}

// Is there solid footing under this spot (and a little to either side)?
function footing(x, h) {
  const solid = (px) => Sim.pushCircle({ x: px, y: -h }, 0.5, polys, null);
  return solid(x - 5) && solid(x + 5);
}

// Shuffle along a surface: plant by the feet, lift a little, glide, set down.
// One step of a walk: where to set the pestle down, and where that takes the
// rabbit. The pestle goes just to one side of a peg, so that the peg takes the
// push, and the rabbit has to end up well to one side of the pestle: standing
// right over it, the pestle cannot be lifted out again without a shove.
// Every step that can be taken from x: set the pestle down at .x, end up at .to.
// The pestle goes into the slot beside a peg. A rabbit that ends up standing
// right over its pestle cannot lift it out, and has to hop to free it (.hop).
function steps(from, want, feet) {
  const out = [];
  for (const g of PEGS) {
    if (g.h < feet - 4) continue;
    if (g.h > feet + 4) break;
    if (g.trap) continue;
    for (const side of [-1, 1]) {
      const tx = g.x + side * (C.PEG_W / 2 + C.TIP_R + 1), o = Math.abs(tx - from);
      if (o < 28 || o > 66) continue;                     // nearer than that the pestle is too short to set down
      if (!footing(tx, feet - 3)) continue;               // past the end peg there is nothing to stand the pestle on
      const near = Math.max(tx - 100, Math.min(tx + 100, want));
      for (const to of [near, tx - 84, tx - 60, tx - 36, tx + 36, tx + 60, tx + 84]) {
        if (!footing(to, feet - 3)) continue;
        const hop = Math.abs(to - tx) < 34;
        out.push({ x: tx, to, hop, cost: Math.abs(to - want) + (hop ? 3 : 0) });
      }
    }
  }
  return out;
}
// The step to take now: the one that gets nearest, counting the step after it,
// since on a short ledge the way to a spot can begin with a step back.
function stepPlan(want, feet) {
  let best = null;
  for (const a of steps(s.x, want, feet)) {
    let score = a.cost;
    for (const b of steps(a.to, want, feet)) if (b.cost + 2 < score) score = b.cost + 2;
    if (!best || score < best.score) best = { score, x: a.x, to: a.to, hop: a.hop };
  }
  return best;
}
function walkTo(x, tol) {
  tol = tol || 8;
  for (let k = 0; k < 40; k++) {
    const dx = x - s.x;
    if (Math.abs(dx) <= tol && s.ground) return true;
    const h0 = H(), feet = h0 - C.BODY_R;
    release();
    const g = stepPlan(x, feet);
    if (!g) return false;
    const side = Math.sign(g.x - s.x);
    run(() => [side * 30, 46], 0.3);                      // pestle up and over to that side
    tipTo(g.x, feet + 26, 0.3);                           // above the slot
    if (!plant(g.x, feet + 2, 0.5)) return false;
    carry(s.x, h0 + 20);
    carry(g.to, h0 + 20);
    if (g.hop) hop();
    rest(0.5);
  }
  return Math.abs(x - s.x) <= tol * 2;
}

// Hook the top of a ledge whose near edge is at edgeX, then pull up and over.
// dir = +1 when the ledge lies to the right, -1 when to the left.
// The pestle does not grip, so it has to be set down behind a peg. This finds
// the first peg in from a ledge's edge and returns the x just past it.
const PEGS = [];
polys.forEach((q) => (q.pegs || []).forEach((g) => { if (Math.abs(g.nx) < 0.2) PEGS.push({ x: g.x, h: -g.y, trap: q.trap }); }));
PEGS.sort((a, b) => a.h - b.h);
function slot(edgeX, topH, dir) {
  let best = null;
  for (const g of PEGS) {
    if (g.h < topH - 4) continue;
    if (g.h > topH + 4) break;
    const d = dir * (g.x - edgeX);
    if (g.trap || d < -8 || d > 60) continue;
    if (!best || d < best.d) best = { d, x: g.x };
  }
  return best ? best.x + dir * (C.PEG_W / 2 + C.TIP_R + 1) : edgeX + dir * 18;
}
function climb(edgeX, topH, dir) {
  const sx = slot(edgeX, topH, dir);
  run(() => [0, 40], 0.4);                               // pestle overhead first, clear of everything
  tipTo(edgeX - dir * 14, topH + 30, 0.7);               // up past the corner
  tipTo(sx, topH + 30, 0.4);                             // in over the ledge, above the pegs
  if (!plant(sx, topH + 2, 0.6) || tipH() < topH) return 'could not hook';
  carry(edgeX - dir * 30, topH + C.BODY_R + 34);         // up close beside the ledge
  if (H() < topH + C.BODY_R) return 'could not pull up';
  carry(s.tx + dir * 20, topH + C.BODY_R + 30);          // lean in over the ledge
  release();
  run(() => [-dir * 20, 50], 0.25);                      // let go: lift the pestle clear of the pegs...
  run(() => [-dir * 46, 8], 0.3);                        // ...and level, then drop onto the ledge
  rest(0.4);
  if (H() < topH + C.BODY_R - 4 || dir * (s.x - edgeX) < -4) return 'did not land on ledge';
  return null;
}

// Route: [label, standX (where to stand before the move), edgeX, topH, dir, tolerance]
const lower = [
  ['바위 1', 330, 398, 70, 1],
  ['바위 2', 498, 534, 150, 1],
  ['돌담', 735, 760, 230, 1],
  ['소나무 가지 1', 930, 960, 340, 1],
  ['소나무 가지 2', 1030, 1000, 450, -1],
  ['소나무 가지 3', 975, 1000, 560, 1],
  ['바위 턱', 1012, 950, 660, -1],
  ['석등', 800, 770, 780, -1],
  ['처마', 722, 668, 876, -1, 22],
  'roof',
  ['감나무 가지 1', 360, 300, 1080, -1, 26],
  ['감나무 가지 2', 172, 210, 1180, 1],
  ['바위 마루', 505, 600, 1240, 1],
  ['탑 기단', 670, 700, 1290, 1],
  ['탑 1층', 706, 730, 1396, 1],
  ['탑 2층', 736, 760, 1502, 1],
  ['탑 3층', 766, 790, 1608, 1]
];
// Zone 4, two ways up to the first cloud.
const kites = [
  ['연 1', 796, 736, 1690, -1],
  ['풍등 1', 592, 568, 1780, -1],
  ['연 2', 462, 440, 1860, -1],
  ['풍등 2', 326, 300, 1950, -1],
  ['연 3', 294, 360, 2050, 1],
  ['풍등 3', 484, 520, 2140, 1],
  ['연 4', 624, 660, 2220, 1],
  ['풍등 4', 784, 810, 2310, 1],
  ['구름 1', 914, 947, 2400, 1]
];
const cliffPath = [
  ['까치 1', 868, 912, 1696, 1, 22],
  ['벼랑 턱 1', 1014, 1072, 1784, 1],
  ['까치 2', 1078, 1020, 1872, -1],
  ['벼랑 턱 2', 1014, 1085, 1960, 1],
  ['까치 3', 1091, 1033, 2048, -1],
  ['벼랑 턱 3', 1027, 1098, 2136, 1],
  ['까치 4', 1104, 1046, 2223, -1],
  ['벼랑 턱 4', 1040, 1110, 2310, 1],
  ['구름 1', 1116, 1043, 2400, -1]
];
// Zone 5, two ways from the first cloud to the eighth.
const clouds = [
  ['구름 2', 952, 888, 2500, -1],
  ['구름 3', 737, 663, 2590, -1],
  ['구름 4', 517, 453, 2690, -1],
  ['구름 5', 266, 193, 2790, -1],
  ['구름 6', 188, 272, 2880, 1],
  ['구름 7', 423, 497, 2980, 1],
  ['구름 8', 686, 717, 3080, 1]
];
const sideClouds = [
  ['샛구름 1', 1037, 1112, 2495, 1],
  ['샛구름 2', 1118, 1043, 2592, -1],
  ['샛구름 3', 1037, 1112, 2689, 1],
  ['샛구름 4', 1118, 1043, 2786, -1],
  ['샛구름 5', 1037, 1112, 2883, 1],
  ['샛구름 6', 1118, 1038, 2980, -1],
  ['구름 8', 968, 918, 3080, -1]
];
// The third way: off the top cliff ledge onto the mesa, then out to the right.
const highland = [
  ['돌단', 1270, 1300, 2396, 1],
  ['고원 풍등 1', 1404, 1440, 2483, 1],
  ['고원 풍등 2', 1544, 1580, 2569, 1],
  ['고원 연', 1684, 1720, 2656, 1],
  ['고원 풍등 3', 1726, 1660, 2742, -1],
  ['고원 구름 1', 1556, 1518, 2829, -1],
  ['고원 구름 2', 1418, 1358, 2915, -1],
  ['고원 구름 3', 1352, 1427, 3002, 1],
  ['고원 구름 4', 1537, 1577, 3086, 1],
  ['고원 구름 5', 1583, 1498, 3170, -1],
  ['고원 구름 6', 1374, 1288, 3262, -1],
  'moonRight'
];
const top = [
  ['구름 9', 722, 628, 3170, -1],
  ['구름 10', 626, 712, 3262, 1],
  'moon'
];
const routes = [
  ['연과 풍등 → 구름길', [].concat(lower, kites, clouds, top)],
  ['벼랑길 → 샛구름', [].concat(lower, cliffPath, sideClouds, top)],
  ['연과 풍등 → 샛구름', [].concat(lower, kites, sideClouds, top)],
  ['벼랑길 → 구름길', [].concat(lower, cliffPath, clouds, top)],
  ['벼랑길 → 고원길', [].concat(lower, cliffPath.slice(0, -1), highland)]
];

function fail(label, why) {
  console.log(`FAIL ${label}: ${why} (at x=${s.x.toFixed(0)}, h=${H().toFixed(0)})`);
  failed++;
  return false;
}

// Up the tiled roof: a few gentle carried steps up the slope (push too hard
// and the pestle skids downhill), then hook the flat ridge cap.
function roof() {
  const surf = (x) => 864 + (610 - x) * (120 / 220);     // roof surface height on the right slope
  for (const x of [560, 505, 455]) {
    run(() => [40, 50], 0.3);
    if (!plant(s.x + 26, H() - 44, 0.6)) return fail('지붕', 'no footing');
    carry(s.x, H() + 24, 90);
    carry(x, surf(x) + 25 + 22, 90);
    run((st) => [st.tx - st.x, 60], 0.3);
    rest(0.3);
  }
  run(() => [-30, 60], 0.3);
  tipTo(386, 1022, 0.7);
  if (!plant(374, 998, 0.6) || tipH() < 1000) return fail('용마루', 'could not hook the ridge');
  carry(s.x, H() + 30, 90);
  carry(352, 996 + C.BODY_R + 22, 90);
  release();
  run(() => [40, 50], 0.3);
  rest(0.5);
  if (H() < 1012 || Math.abs(s.x - 360) > 30) return fail('용마루', 'not on the ridge');
  if (VERBOSE) console.log(`ok   용마루  x=${s.x.toFixed(0)} h=${H().toFixed(0)} t=${time.toFixed(1)}s`);
  return true;
}

// Over a horn of the moon and into the bowl. side = -1 comes from the left
// horn (the main path), +1 from the right horn (고원길): a mirror image.
// The real moon at the top is the same shape, moved (ox, oh).
function moon(side, ox, oh, there) {
  ox = ox || 0; oh = oh || 0; there = there || Sim.atMoon;
  const mx = (x) => (side < 0 ? x : 2000 - x) + ox;     // mirror about the moon's centre for the right horn
  if (!walkTo(mx(772))) return fail('달', 'could not walk to the cloud edge');
  run(() => [0, 40], 0.4);
  tipTo(mx(812), 3354 + oh, 0.8);                        // over the tip of the horn
  if (!plant(mx(866), 3296 + oh, 0.8)) return fail('달', 'could not hook the moon');
  carry(s.x, 3380 + oh, 90);
  carry(mx(852), 3392 + oh, 90);
  carry(mx(892), 3372 + oh, 90);
  release();
  run(() => [-side * 10, 60], 4, (st) => there(st));
  if (!there(s)) return fail('달', 'not in the bowl');
  if (VERBOSE) console.log(`ok   달  x=${s.x.toFixed(0)} h=${H().toFixed(0)} t=${time.toFixed(1)}s`);
  return true;
}

// Out of the moon's bowl: the first star hangs right over the middle, so the
// pestle goes out sideways, up past the star's edge and hooks it from above.
function firstStar() {
  const P = Sim.UPPER.plats[0], top = P.top, edge = P.x + P.w;
  run(() => [0, 50], 3);                                 // pestle up, and slide to the middle of the bowl
  run(() => [64, 20], 0.4);
  const sx = slot(edge, top, -1);
  tipTo(edge + 18, top + 26, 0.7);
  tipTo(sx, top + 26, 0.3);
  if (!plant(sx, top + 2, 0.6) || tipH() < top) return fail('별 1', 'could not hook');
  carry(edge + 30, H() + 22, 90);                        // sideways out from under it...
  carry(edge + 30, top + C.BODY_R + 34, 90);             // ...then up beside it
  carry(edge - 24, top + C.BODY_R + 30);
  hop();
  rest(0.4);
  if (H() < top + C.BODY_R - 4 || s.x > edge + 4) return fail('별 1', 'did not land on the star');
  if (VERBOSE) console.log(`ok   별 1  x=${s.x.toFixed(0)} h=${H().toFixed(0)} t=${time.toFixed(1)}s`);
  return true;
}

// Up a slope, the way the roof is climbed: plant the pestle downhill, lift,
// glide half a pace uphill, set down. o: the slope's two ends, which way is
// up (u), and where on the top flat to finish.
function slope(o) {
  const surf = (x) => o.hs + (o.he - o.hs) * Math.max(0, Math.min(1, (x - o.xs) / (o.xe - o.xs)));
  for (let k = 0; k < 40 && (o.endX - s.x) * o.u > 6; k++) {
    run(() => [-o.u * 40, 50], 0.3);
    if (!plant(s.x - o.u * 26, H() - 44, 0.6)) return fail('비탈', 'no footing');
    carry(s.x, H() + 24, 90);
    const nx = s.x + o.u * Math.min(52, (o.endX - s.x) * o.u);
    carry(nx, surf(nx) + 25 + C.BODY_R, 90);
    run((st) => [st.tx - st.x, 60], 0.3);
    rest(0.3);
  }
  if (Math.abs(H() - (o.he + C.BODY_R)) > 3 || Math.abs(s.x - o.endX) > 30) return fail('비탈', 'did not reach the top of the slope');
  if (VERBOSE) console.log(`ok   비탈  x=${s.x.toFixed(0)} h=${H().toFixed(0)} t=${time.toFixed(1)}s`);
  return true;
}

function leg(r) {
  if (r === 'roof') { trace = TRACE === '지붕'; return roof(); }
  if (r === 'moon') { trace = TRACE === '달'; return moon(-1); }
  if (r === 'moonRight') { trace = TRACE === '달'; return moon(1); }
  if (r === 'firstStar') { trace = TRACE === '별 1'; return firstStar(); }
  if (r[0] === 'skip') return true;                     // a place part-way up a slope: the next leg walks the lot
  if (r[0] === 'ramp') { trace = TRACE === 'ramp'; return slope(r[1]); }
  if (r === 'realMoon') { trace = TRACE === '진짜 달'; return moon(-1, Sim.UPPER.off, Sim.LIFT, Sim.hasWon); }
  const [label, standX, edgeX, topH, dir, tol] = r;
  trace = TRACE !== '' && label === TRACE;
  if (H() > topH + C.BODY_R - 4) {
    if (VERBOSE) console.log(`skip ${label} (already at h=${H().toFixed(0)})`);
    return true;
  }
  if (!walkTo(standX, tol)) return fail(label, `could not walk to x=${standX}`);
  let err = climb(edgeX, topH, dir);
  if (label === '처마' && err === 'did not land on ledge' && H() > topH - 12 && s.x < 668) err = null; // lands in the eave's dip
  if (err) return fail(label, err);
  if (VERBOSE) console.log(`ok   ${label}  x=${s.x.toFixed(0)} h=${H().toFixed(0)} t=${time.toFixed(1)}s`);
  return true;
}

for (const [name, route] of routes) {
  Object.assign(s, Sim.newState());
  hand[0] = 60; hand[1] = 50; time = 0;
  const before = failed;
  run(() => [46, 8], 1);
  if (Math.abs(H() - C.BODY_R) > 1) fail('시작', 'does not rest on the ground');
  for (const r of route) if (!leg(r)) break;
  if (failed === before) console.log(`PASS ${name}: reached the moon in ${time.toFixed(0)}s of game time.`);
  else console.log(`     (on route ${name})`);
}

// From the moon (108 m) to the real moon (1972 m), once from each horn's side.
// The climber must get there without setting off a single false step.
for (const [name, lowerRoute] of [routes[0], routes[4]]) {
  Object.assign(s, Sim.newState());
  hand[0] = 60; hand[1] = 50; time = 0;
  const before = failed;
  run(() => [46, 8], 1);
  let touched = 0;
  for (const r of [].concat(lowerRoute, ['firstStar'], Sim.UPPER.legs.slice(1), ['realMoon'])) {
    if (!leg(r)) break;
    if (s.trapHit) { s.trapHit = false; touched++; if (VERBOSE) console.log(`     touched a false step on ${r[0] || r}`); }
  }
  if (failed === before && touched) fail('함정', `the climber set off ${touched} false step(s)`);
  if (failed === before) console.log(`PASS ${name} → 진짜 달: ${Sim.END_M} m in ${time.toFixed(0)}s of game time, ` +
    `${Sim.UPPER.steps} steps above the moon (${Sim.UPPER.feats} shafts and slopes), ${Sim.UPPER.traps} false steps left alone.`);
  else console.log(`     (on the long climb after ${name})`);
}

// A false step holds, drops, and comes back.
function trapChecks() {
  const check = (ok, what) => { if (ok) console.log(`PASS ${what}`); else fail('함정', what); };
  // the false lantern beside lantern 2: x 30..140, top 2040
  Object.assign(s, Sim.newState(85, 2040 + C.BODY_R + 1)); hand[0] = 0; hand[1] = 60;
  run(() => [0, 60], C.TRAP_HOLD * 0.6);
  check(s.trapHit && H() > 2040 + C.BODY_R - 2, 'a false step holds for a moment when touched');
  run(() => [0, 60], 1.2);
  check(H() < 1900, 'then it drops and the rabbit goes with it');
  run(() => [0, 60], C.TRAP_BACK + 1);
  Object.assign(s, Sim.newState(85, 2040 + C.BODY_R + 1), { traps: s.traps }); hand[0] = 0; hand[1] = 60;
  run(() => [0, 60], C.TRAP_HOLD * 0.6);
  check(H() > 2040 + C.BODY_R - 2, 'and it is back in place a while later');
  // the pestle alone is enough to set one off
  Object.assign(s, Sim.newState(200, 1972)); hand[0] = -46; hand[1] = 8;      // on lantern 2, the false one to the left
  run(() => [-46, 8], 0.5);
  s.trapHit = false;
  tipTo(120, 2064, 0.7); plant(110, 2042, 0.6);
  check(s.trapHit, 'the pestle alone sets it off');
  run((st) => [-90, 60], 1.0);
  check(!s.tipContact || -s.ty < 2030, 'and the pestle cannot hold on to one that has dropped');
}
trapChecks();

// Every checkpoint is a place the rabbit can be put down and stay.
function checkpointChecks() {
  let bad = 0, prev = -Infinity;
  for (const c of Sim.CHECKPOINTS) {
    Object.assign(s, Sim.newState(c.x, c.h + 26)); hand[0] = 60; hand[1] = 50;
    run(() => [60, 50], 2);
    const ok = Math.abs(H() - c.h) < 3 && Math.abs(s.x - c.x) < 30 && !s.trapHit && c.h > prev;
    if (!ok) { bad++; fail('저장 지점', `x=${c.x}, h=${c.h}: the rabbit ends at x=${s.x.toFixed(0)}, h=${H().toFixed(0)}`); }
    prev = c.h; s.trapHit = false;
  }
  const up = Sim.UPPER.marks;
  let widest = 0;
  for (let i = 1; i < up.length; i++) widest = Math.max(widest, up[i].h - up[i - 1].h);
  widest = Math.max(widest, Sim.END.floor - up[up.length - 1].h);
  if (!bad) console.log(`PASS all ${Sim.CHECKPOINTS.length} checkpoints hold the rabbit (${up.length} above the moon, at most ${Math.round(widest / C.UNITS_PER_M)} m apart)`);
}
checkpointChecks();

// A shove into a hard wall wedges the rabbit; waggling the pestle frees it.
function wedgeChecks() {
  const still = () => [46, 8];
  const check = (ok, what) => { if (ok) console.log(`PASS ${what}`); else fail('끼임', what); };

  // On the rock outcrop beside the pagoda, 100 units from the mesa's face.
  Object.assign(s, Sim.newState(1170, 1262)); hand[0] = 46; hand[1] = 8;
  run(still, 0.5);
  Sim.knock(s, 620, -300);
  run(still, 1.5, (st) => st.stuck > 0);
  check(s.stuck > 0 && s.wedged && Math.abs(s.x - (Sim.MESA.x - C.BODY_R)) < 2, 'a shove into the cliff wedges the rabbit');
  const hx = s.x, hh = H();
  run(still, 2);
  check(s.stuck > 0 && s.x === hx && H() === hh, 'a wedged rabbit stays put while the pestle is still');
  let t = 0;
  run(() => { t += C.DT; return [Math.sin(t * 14) * 110, 40]; }, 6, (st) => st.stuck <= 0);
  check(s.stuck <= 0 && s.freed, 'waggling the pestle works it free');

  // Left alone, the wall lets go by itself.
  Object.assign(s, Sim.newState(1170, 1262)); hand[0] = 46; hand[1] = 8;
  run(still, 0.5);
  Sim.knock(s, 620, -300);
  run(still, C.WEDGE_MAX + 3);
  check(s.stuck <= 0 && s.freed, 'the wall lets go after a while without waggling');

  // Paper is too soft to wedge in: shoved from a lantern into the kite beside it.
  Object.assign(s, Sim.newState(540, 2162)); hand[0] = -46; hand[1] = 8;
  run(() => [-46, 8], 0.5);
  s.wedged = false;
  Sim.knock(s, 620, -300);
  run(() => [-46, 8], 2);
  check(!s.wedged && s.stuck <= 0, 'a shove into a kite does not wedge');

  // Without a shove, even a hard run at a wall does not wedge.
  Object.assign(s, Sim.newState(1170, 1262)); hand[0] = 46; hand[1] = 8;
  run(still, 0.5);
  s.wedged = false; s.vx = 620; s.vy = -300;
  run(still, 1.5);
  check(!s.wedged && s.stuck <= 0, 'hitting a wall without being shoved does not wedge');
}
wedgeChecks();

// Beside the house the shelf is open: a slip there goes back to the bottom.
function dropChecks() {
  const drop = (x, h, what, maxH) => {
    Object.assign(s, Sim.newState(x, h)); hand[0] = 0; hand[1] = 60;
    run(() => [0, 60], 6);                                 // pestle held overhead, out of the way
    if (H() <= maxH && s.ground) console.log(`PASS ${what} (lands at x=${s.x.toFixed(0)}, h=${H().toFixed(0)})`);
    else fail('낙하', `${what}: stopped at h=${H().toFixed(0)}`);
  };
  drop(645, 760, 'the shaft between the house and the lantern drops to the first rocks', 180);
  drop(60, 760, 'off the left end of the shelf drops to the ground', 30);
  drop(20, 1000, 'past the left eave of the roof drops to the ground', 30);
}
dropChecks();

if (failed) { console.log(`\n${failed} failure(s)`); process.exit(1); }
console.log('Every route reaches the dish at 108 m, and the balloon at 1972 m can be reached from it.');
