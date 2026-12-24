/*
 * sim.js: physics and level for 토끼탈 퇴근길. The level was first drawn as a
 * mountain night (pine, tiled house, pagoda, kites, moon) and is now skinned
 * as a city; the kind names in here are the old ones. No DOM here, so the same file
 * runs in the browser (window.Sim) and in node (module.exports) for tests.
 *
 * Coordinates: x grows right, y grows DOWN (canvas style). The level is
 * authored in "height" (h = -y) because that is easier to reason about.
 *
 * The rabbit is a circle. It holds a pestle whose tip follows the pointer
 * within arm's reach. The tip cannot enter terrain, so when the pointer asks
 * for a spot inside the ground the tip stays on the surface and the leftover
 * distance acts as a spring that pushes the rabbit the other way.
 */
(function (root) {
  'use strict';

  var C = {
    BODY_R: 22,      // rabbit radius
    TIP_R: 9,        // pestle head radius
    POLE_MIN: 30,    // shortest reach from body centre to tip
    POLE_MAX: 128,   // longest reach
    G: 1300,         // gravity, units/s^2
    K: 1100,         // pestle spring stiffness (acceleration per unit of error)
    DAMP: 50,        // pestle spring damping (lower = the rabbit carries more of its swing)
    A_MAX: 7500,     // cap on pestle acceleration
    TIP_SPEED: 1500, // how fast the tip may swing through the air
    TIP_SPEED_LOAD: 540, // ...and how fast while it is bearing weight
    TIP_FOLLOW: 26,  // pointer-follow smoothing rate, 1/s
    TIP_MU: 0,       // the pestle has no grip of its own: it slides on everything...
    PEG_H: 8,        // ...and holds only where it is caught between the pegs that
    PEG_W: 4,        //    stand in rows along the top of every step
    PEG_EVERY: 23,   //    (at least this far apart, so the head just fits between two)
    BODY_MU: 0.48,   // default rabbit friction on terrain
    V_MAX: 1900,     // speed cap
    KNOCK_TIME: 2.5, // how long after a shove a hard wall can still catch the rabbit
    WEDGE_SPEED: 260,// hitting a wall faster than this while shoved wedges the rabbit in
    WEDGE_NEED: 1000,// how far the pestle must be waggled to work free
    WEDGE_MAX: 4,    // ...or how long until the wall lets go by itself, seconds
    TRAP_HOLD: 0.5,  // a false step holds this long after it is first touched, then drops
    TRAP_BACK: 7,    // ...and is back in its place this long after the touch
    DT: 1 / 240,     // fixed physics step
    UNITS_PER_M: 30
  };

  var ZONES = [
    { name: '골목', from: 0 },
    { name: '슈퍼', from: 660 },
    { name: '송신탑', from: 1240 },
    { name: '간판 거리', from: 1650 },
    { name: '매연 구름', from: 2400 },
    { name: '접시', from: 3200 },
    { name: '네온', from: 3700 },
    { name: '불야성', from: 12000 },
    { name: '실외기 숲', from: 24000 },
    { name: '전광판', from: 36000 },
    { name: '꼭대기', from: 48000 },
    { name: '열기구', from: 59100 }
  ];

  // The first moon, 108 m up, is only where the fall stops being total. The
  // real one is at 1972 m: same shape, so far up that the way there is laid
  // out by rule (planUpper) instead of by hand.
  var MOON = { cx: 1000, cy: 3400, R: 190, icx: 1000, icy: 3470, ir: 223.8, floor: 3246 };
  var END_M = 1972;
  var LIFT = END_M * 30 - MOON.floor;            // how far the real moon is above the first
  var END = { cx: 0, cy: MOON.cy + LIFT, R: MOON.R, icx: 0, icy: MOON.icy + LIFT, ir: MOON.ir, floor: MOON.floor + LIFT };
  var SKY_TOP = END.floor + 1500;
  var BAND = 400;                                // terrain is indexed in bands this tall
  var START = { x: 200, h: 22 };
  // The world's side walls. The right-hand cliff is a mesa: below its top the
  // world ends at x = 1200, above it the sky opens out to WORLD.maxX.
  var WORLD = { minX: -500, maxX: 1900 };
  var MESA = { x: 1200, top: 2310 };
  // Only these catch a shoved rabbit. Paper, clouds and birds are too soft.
  var HARD = { cliff: true, wall: true, rock: true, stone: true };

  // ---------------------------------------------------------- upper plan

  function rng(seed) {
    return function () {
      seed = (seed + 0x6D2B79F5) | 0;
      var x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
      return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
    };
  }

  var THICK = { star: 14, cloud: 44, lamp: 84, kite: 90, bird: 20, meteor: 46 };
  // What each stretch of sky is made of, as [kind, weight] pairs.
  var MIX = [
    [12000, [['star', 6], ['cloud', 4]]],
    [24000, [['cloud', 5], ['lamp', 3], ['star', 2]]],
    [36000, [['meteor', 5], ['star', 3], ['bird', 2]]],
    [48000, [['kite', 4], ['lamp', 3], ['star', 2], ['meteor', 1]]],
    [1e9, [['star', 3], ['cloud', 2], ['meteor', 2], ['bird', 2], ['kite', 1]]]
  ];

  // Lay out the climb from the first moon to the real one. Every step keeps
  // to distances that the hand-built level uses and the scripted climber
  // manages: 38 to 62 across, about 91 up. The way runs sideways for a few
  // steps and then doubles back over itself. Returns the platforms, the
  // climber's legs (see tests), and how far sideways the top assembly sits.
  function planUpper(seed) {
    var r = rng(seed), plats = [], legs = [];
    var XMIN = WORLD.minX + 70, XMAX = WORLD.maxX - 70;
    var first = { kind: 'star', x: 958, w: 84, top: MOON.floor + 108, t: 12 };
    var lastTop = 2980 + LIFT;                       // the step that stands in for cloud 7 under the real moon
    var n = Math.round((lastTop - first.top) / 91), rise = (lastTop - first.top) / n;
    plats.push(first);
    legs.push(['별 1', MOON.cx, first.x + first.w, first.top, -1, 40]);

    function pick(top) {
      var m = 0, i, sum = 0, v;
      while (top >= MIX[m][0]) m++;
      for (i = 0; i < MIX[m][1].length; i++) sum += MIX[m][1][i][1];
      v = r() * sum;
      for (i = 0; i < MIX[m][1].length; i++) { v -= MIX[m][1][i][1]; if (v < 0) return MIX[m][1][i][0]; }
      return MIX[m][1][0][0];
    }
    function make(kind, top, i) {
      var k = i / n, w = kind === 'bird' ? 96 + r() * 12 : 185 - 40 * k + r() * 50;
      var q = { kind: kind, x: 0, w: Math.round(w), top: Math.round(top), t: THICK[kind] };
      if (kind === 'lamp' || kind === 'kite') q.opt = { mu: 0.6, hue: i % 3 };
      if (kind === 'bird') q.opt = { face: r() < 0.5 ? 1 : -1 };
      if (kind === 'star') q.opt = { mu: 0.55 };
      if (kind === 'meteor') q.opt = { sub: 'meteor' };
      return q;
    }
    function inset(q) { return q.kind === 'cloud' ? 17 : 8; }     // how far in from an edge the climber stands
    function lip(q) { return q.kind === 'cloud' ? 12 : 0; }       // a cloud's flat top starts past its round corner

    var cur = first, d = 1, run = 0, runLen = 2, i, turned, extras = [];
    // Put q beside cur: straight on, or doubling back if `turn` (or if there
    // is no room the wanted way). Returns whether it doubled back.
    function place(q, turn) {
      for (var tries = 0; tries < 2; tries++) {
        var dd = turn ? -d : d;
        var gap = turn ? (cur.kind === 'cloud' ? 50 + r() * 5 : 58 + r() * 2) : 38 + r() * 10;
        var ec = dd > 0 ? cur.x + cur.w : cur.x;
        q.x = Math.round(dd > 0 ? ec + gap : ec - gap - q.w);
        if (q.x >= XMIN && q.x + q.w <= XMAX) break;
        turn = !turn;                                  // no room that way: go the other
      }
      return turn;
    }
    function topAt(i) { return i === n ? lastTop : Math.round(first.top + rise * i + (i % 2 ? 2 : -2)); }
    // Record q as the next step of the way, reached going in direction d.
    function step(q, didTurn) {
      var en = d > 0 ? q.x : q.x + q.w;
      legs.push([q.kind + ' ' + plats.length, Math.round((d > 0 ? cur.x + cur.w : cur.x) - d * inset(cur)), en + d * lip(q), q.top, d]);
      q.dir = d; q.turned = didTurn;
      plats.push(q);
      cur = q;
    }

    // A stretch that goes straight up: two pillars with rungs sticking out of
    // them by turns, left, right, left. The last rung lies across the top of
    // its pillar, and the way goes on from there. Returns how many steps it
    // used, or 0 if there is no room for it here.
    function shaft(i) {
      var m = 6, w = 112, P = 36, GAP = 59, d0 = d, j, q, tops = [];
      var a0 = d0 > 0 ? cur.x + cur.w + 42 : cur.x - 42 - w;
      var near = d0 > 0 ? a0 : a0 + w, far = d0 > 0 ? a0 + w : a0;    // inner and outer edge of the rungs on the way-in side
      var other = near - d0 * (GAP + w);                              // outer edge of the rungs on the other side
      var out = far + d0 * (P + 300), lim = other - d0 * P;
      if (d0 > 0 ? out > XMAX || lim < WORLD.minX + 10 : out < XMIN || lim > WORLD.maxX - 10) return 0;
      for (j = 0; j <= m; j++) {
        q = { kind: 'stone', x: j % 2 ? (d0 > 0 ? other : other - w) : a0, w: w, top: topAt(i + j), t: 22, opt: { sub: 'rung' }, feat: true };
        if (j === m) { q.w += P; if (d0 < 0) q.x -= P; }
        if (j > 0) d = -d;
        step(q, j > 0);
        tops.push(q.top);
      }
      extras.push({ kind: 'stone', x: d0 > 0 ? far : far - P, w: P, top: tops[m] - 22, t: tops[m] - tops[0], opt: { sub: 'pillar' } });
      extras.push({ kind: 'stone', x: d0 > 0 ? other - P : other, w: P, top: tops[m], t: tops[m] - tops[1] + 22, opt: { sub: 'pillar' } });
      return m + 1;
    }

    // A stretch that goes up on the slant: a short flat to land on, a long
    // slope (1 up for 2 across), and a flat at the top to leave from.
    function slope(i) {
      var k = 3, T0 = topAt(i), T1 = topAt(i + k), across = (T1 - T0) * 2, PAD0 = 70, PAD1 = 96, TH = 30, j, q;
      var x0 = d > 0 ? cur.x + cur.w + 42 : cur.x - 42;               // near edge of the low flat
      var xs = x0 + d * PAD0, xe = xs + d * across, xend = xe + d * PAD1, out = xend + d * 300;
      if (d > 0 ? out > XMAX : out < XMIN) return 0;
      for (j = 0; j <= k; j++) {
        var cx = j === 0 ? x0 + d * PAD0 / 2 : j === k ? xe + d * PAD1 / 2 : xs + d * across * j / k;
        var hw = j === 0 ? PAD0 / 2 : j === k ? PAD1 / 2 : 40;
        q = { kind: 'ramp', x: Math.round(cx - hw), w: hw * 2, top: Math.round(T0 + (T1 - T0) * j / k), t: TH, virtual: true, feat: true };
        if (j === 0) { step(q, false); continue; }
        q.dir = d; q.turned = false;
        plats.push(q); cur = q;
        legs.push(j < k ? ['skip'] : ['ramp', { xs: xs, hs: T0, xe: xe, he: T1, u: d, endX: xe + d * PAD1 / 2 }]);
      }
      extras.push({
        kind: 'ramp', opt: { mu: 0.7 }, x: Math.min(x0, xend), w: Math.abs(xend - x0), top: T1, t: T1 - T0 + TH,
        poly: [[x0, T0], [xs, T0], [xe, T1], [xend, T1], [xend, T1 - TH], [xe, T1 - TH], [xs, T0 - TH], [x0, T0 - TH]]
      });
      return k + 1;
    }

    var nextFeat = 3, feats = 0, used;
    for (i = 1; i <= n; i++) {
      if (i >= nextFeat && i < n - 16) {
        // by turns, a shaft and a slope; a slope needs a long clear run, so
        // the way goes on as usual until there is one (or, after a while, a shaft will do)
        used = feats % 2 ? slope(i) || (i > nextFeat + 14 ? shaft(i) : 0) : shaft(i) || (i > nextFeat + 14 ? slope(i) : 0);
        if (used) {
          i += used - 1; feats++;
          nextFeat = i + (feats === 1 ? 3 : 12 + Math.floor(r() * 10));
          run = 0; runLen = 2;                         // and straight on out of it
          continue;
        }
      }
      var kind = i === n ? 'cloud' : pick(first.top + rise * i);
      var q = make(kind, topAt(i), i);
      if (i === n) q.w = 205;
      var want = run >= runLen && i > 2;
      // near the top the way is steered to end heading right
      if (i > n - 3) want = d < 0 && i === n - 2;
      turned = place(q, want);
      // Doubling back twice in a row puts this step right over the one before
      // last, so it must be a thin one or there is no room to climb past it.
      if (turned && cur.turned && q.t > 46) {
        q = make(r() < 0.5 ? 'star' : 'cloud', q.top, i);
        turned = place(q, want);
      }
      if (turned) { d = -d; run = 0; runLen = 1 + Math.floor(r() * 5); }
      run++;
      step(q, turned);
    }

    // The same last three clouds as under the first moon, moved to wherever
    // the way came out.
    var off = cur.x + cur.w - 700;
    plats.push({ kind: 'cloud', x: 705 + off, w: 225, top: 3080 + LIFT, t: 44 });
    plats.push({ kind: 'cloud', x: 500 + off, w: 140, top: 3170 + LIFT, t: 44 });
    plats.push({ kind: 'cloud', x: 700 + off, w: 100, top: 3262 + LIFT, t: 44 });
    legs.push(['끝 구름 1', 686 + off, 717 + off, 3080 + LIFT, 1]);
    legs.push(['끝 구름 2', 722 + off, 628 + off, 3170 + LIFT, -1]);
    legs.push(['끝 구름 3', 626 + off, 712 + off, 3262 + LIFT, 1]);
    var good = plats[n].dir > 0 && plats[n - 1].dir > 0 && off >= -880 && off <= 660;

    // False steps: on the side of a step where the way does not go, at the
    // height of the next one. Never where the climber has to pass.
    var traps = 0;
    for (i = 3; i < n - 3; i++) {
      if (r() > 0.1) continue;
      var at = plats[i], nx = plats[i + 1], side = -nx.dir;
      if (at.feat || nx.feat || plats[i - 1].feat) continue;         // not in the shafts or on the slopes
      // Where the way goes straight on, the false step hangs over the step
      // below, so only a thin one leaves room to climb past underneath.
      var tk = nx.dir === at.dir ? (r() < 0.7 ? 'star' : 'bird') : pick(nx.top);
      var tq = make(tk, nx.top + Math.round(r() * 8 - 4), i);
      var te = (side > 0 ? at.x + at.w : at.x) + side * (58 + r() * 4);
      tq.x = Math.round(side > 0 ? te : te - tq.w);
      if (tq.x < XMIN || tq.x + tq.w > XMAX) continue;
      var clash = false;
      for (var j = Math.max(0, i - 4); j <= Math.min(n, i + 5) && !clash; j++) {
        var o = plats[j];
        if (tq.x - 26 < o.x + o.w && tq.x + tq.w + 26 > o.x && tq.top - tq.t - 50 < o.top && tq.top + 50 > o.top - o.t) clash = true;
        if (j > 0 && !clash && legs[j].length > 4) {   // the column the climber rises through on leg j
          var lg = legs[j], cx = lg[2] - lg[4] * 30;
          if (tq.x - 4 < cx + 22 && tq.x + tq.w + 4 > cx - 22 && tq.top - tq.t < lg[3] + 84 && tq.top > plats[j - 1].top) clash = true;
        }
      }
      for (j = 0; j < extras.length && !clash; j++) {
        o = extras[j];
        if (tq.x - 60 < o.x + o.w && tq.x + tq.w + 60 > o.x && tq.top - tq.t - 60 < o.top && tq.top + 60 > o.top - o.t) clash = true;
      }
      if (clash) continue;
      tq.trap = true; traps++;
      plats.push(tq);
    }
    // Checkpoints: about every 100 m, on a real step broad enough to wake up on.
    var marks = [], nextAt = MOON.floor + 3000;
    for (i = 4; i < n - 8; i++) {
      var m = plats[i];
      if (m.top < nextAt || m.w < 130 || m.kind === 'bird' || m.virtual) continue;
      marks.push({ x: m.x + m.w / 2, h: m.top + C.BODY_R });
      nextAt = m.top + 3000;
    }
    return { plats: plats, extras: extras, legs: legs, off: off, good: good, steps: n, traps: traps, feats: feats, marks: marks, seed: seed };
  }

  var UPPER = (function () {
    for (var seed = END_M; ; seed++) { var u = planUpper(seed); if (u.good) return u; }
  })();
  END.cx = MOON.cx + UPPER.off; END.icx = END.cx;

  // Where the rabbit comes back to after a fall, lowest first. A checkpoint
  // counts once the rabbit has come to rest at its height or above (the moon:
  // in the bowl). x and h are where the rabbit's centre rests.
  var CHECKPOINTS = [
    { x: 300, h: 700 + C.BODY_R },                 // the house's stone base
    { x: 640, h: 1240 + C.BODY_R },                // the rock at the foot of the pagoda
    { x: 995, h: 2400 + C.BODY_R },                // the first cloud
    { x: MOON.cx, h: MOON.floor + C.BODY_R, moon: true }
  ].concat(UPPER.marks);
  var CP_DROP = 300;                               // falling this far below the last one sends the rabbit back to it

  // ---------------------------------------------------------------- level

  function makeLevel() {
    var polys = [];

    function add(kind, ptsH, opt) {
      var pts = [], minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (var i = 0; i < ptsH.length; i++) {
        var x = ptsH[i][0], y = -ptsH[i][1];
        pts.push({ x: x, y: y });
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
      var p = { kind: kind, pts: pts, minX: minX, maxX: maxX, minY: minY, maxY: maxY, mu: C.BODY_MU, id: polys.length };
      if (opt) for (var k in opt) p[k] = opt[k];
      polys.push(p);
      return p;
    }

    // Rectangle whose top surface sits at height `top` and hangs down `t`.
    function rect(kind, x, top, w, t, opt) {
      var o = { rx: x, ry: -top, rw: w, rh: t };
      if (opt) for (var k in opt) o[k] = opt[k];
      return add(kind, [[x, top], [x + w, top], [x + w, top - t], [x, top - t]], o);
    }

    // Flat-topped pill for clouds.
    function cloud(x, top, w) {
      var t = 44, r = 12, seg = 4, pts = [];
      var corners = [
        [x + w - r, top - r, -90], [x + w - r, top - t + r, 0],
        [x + r, top - t + r, 90], [x + r, top - r, 180]
      ];
      for (var c = 0; c < 4; c++) {
        for (var i = 0; i <= seg; i++) {
          var a = (corners[c][2] + (90 * i) / seg) * Math.PI / 180;
          // angles here are in screen sense: -90 is up
          pts.push([corners[c][0] + Math.cos(a) * r, corners[c][1] - Math.sin(a) * r]);
        }
      }
      return add('cloud', pts, { rx: x, ry: -top, rw: w, rh: t, mu: 0.45 });
    }

    // Ground and the two cliff faces that close the world.
    rect('ground', WORLD.minX - 400, 0, WORLD.maxX - WORLD.minX + 800, 400);
    rect('cliff', WORLD.minX - 400, SKY_TOP, 400, SKY_TOP + 400);
    rect('cliff', MESA.x, MESA.top, WORLD.maxX - MESA.x + 400, MESA.top + 400, { sub: 'mesa' });
    rect('cliff', WORLD.maxX, SKY_TOP, 400, SKY_TOP - MESA.top);

    // Zone 1: 벼랑 아래. Boulders, a stone wall, then a pine up to the shelf.
    add('rock', [[352, 0], [372, 44], [398, 70], [508, 70], [520, 62], [520, 0]]);
    add('rock', [[520, 0], [520, 138], [534, 150], [760, 150], [760, 0]]);
    rect('wall', 760, 230, 240, 230);
    rect('branch', 960, 340, 180, 22, { tree: 'pine' });
    rect('branch', 820, 450, 180, 22, { tree: 'pine' });
    rect('branch', 1000, 560, 160, 22, { tree: 'pine' });
    add('rock', [[1000, 0], [1000, 118], [1096, 118], [1120, 96], [1120, 0]]);   // a step out of the hollow behind the wall
    // The shelf the house stands on is open on both sides of the house: off
    // the left end, and down a shaft between the house and the stone lantern.
    // A slip beside the house goes all the way back to the bottom.
    add('rock', [[100, 660], [605, 660], [605, 596.4], [600, 596], [250, 560], [100, 506]], { sub: 'shelf' });
    add('rock', [[685, 660], [950, 660], [950, 632], [900, 618], [685, 602.2]], { sub: 'shelf' });

    // Zone 2: 기와집. Stone base, stone lantern, a tiled roof, a persimmon tree.
    rect('stone', 120, 700, 480, 40, { sub: 'base' });
    rect('stone', 690, 780, 80, 120, { sub: 'lantern' });
    add('roof', [
      [50, 884], [80, 872], [110, 864], [330, 984], [330, 996], [390, 996], [390, 984],
      [610, 864], [640, 872], [670, 884], [670, 858], [610, 846], [110, 846], [50, 858]
    ], { mu: 0.62 });
    rect('branch', 0, 1080, 300, 24, { tree: 'persimmon' });
    rect('branch', 210, 1180, 310, 24, { tree: 'persimmon' });
    add('rock', [[600, 1240], [1200, 1240], [1200, 1000], [900, 1130], [600, 1208]], { sub: 'outcrop' });

    // Zone 3: 돌탑. Three storeys, each a narrow body under a broad slab, so
    // every level leaves a good 120 units to stand on beside the body above.
    rect('stone', 700, 1290, 440, 50, { sub: 'pbase' });
    rect('stone', 830, 1370, 180, 80, { sub: 'pbody' });
    rect('stone', 730, 1396, 380, 26, { sub: 'pslab' });
    rect('stone', 855, 1476, 130, 80, { sub: 'pbody' });
    rect('stone', 760, 1502, 320, 26, { sub: 'pslab' });
    rect('stone', 878, 1582, 84, 80, { sub: 'pbody' });
    rect('stone', 790, 1608, 260, 26, { sub: 'pslab' });
    rect('stone', 912, 1690, 16, 82, { sub: 'spire' });

    // Zone 4: 연과 풍등. Shield kites and sky lanterns hanging in the air.
    // Broad tops with short hops between them, and paper that does not slip.
    var paper = 0.6;
    rect('kite', 586, 1690, 150, 70, { hue: 0, mu: paper });   // shallow, so it does not hang beside the pagoda's top slab
    rect('lamp', 456, 1780, 112, 84, { mu: paper });
    rect('kite', 320, 1860, 120, 100, { hue: 1, mu: paper });
    rect('lamp', 180, 1950, 120, 84, { mu: paper });
    rect('kite', 360, 2050, 130, 100, { hue: 2, mu: paper });
    rect('lamp', 520, 2140, 110, 84, { mu: paper });
    rect('kite', 660, 2220, 130, 100, { hue: 0, mu: paper });
    rect('lamp', 810, 2310, 110, 84, { mu: paper });

    // The other way up zone 4: 벼랑길. Rock ledges on the right cliff with
    // magpies holding still between them. Shorter than the kites, and narrower.
    function ledge(left, top) {
      return add('rock', [[left, top], [1200, top], [1200, top - 70], [left + 14, top - 30], [left, top - 18]], { sub: 'ledge' });
    }
    rect('bird', 930, 1696, 90, 20, { face: 1 });      // perched against the pagoda's finial
    ledge(1072, 1784);
    rect('bird', 935, 1872, 85, 20, { face: -1 });
    ledge(1085, 1960);
    rect('bird', 945, 2048, 88, 20, { face: 1 });
    ledge(1098, 2136);
    rect('bird', 958, 2223, 88, 20, { face: -1 });
    ledge(1110, 2310);

    // Zone 5: 구름길. The first cloud is where both ways up zone 4 meet.
    cloud(935, 2400, 120);
    cloud(720, 2500, 180);
    cloud(500, 2590, 175);
    cloud(250, 2690, 215);
    cloud(40, 2790, 165);
    cloud(260, 2880, 180);
    cloud(485, 2980, 215);
    cloud(705, 3080, 225);
    cloud(500, 3170, 140);
    cloud(700, 3262, 100);

    // The other way through the clouds: 샛구름, a tight ladder of small clouds
    // up the right side that rejoins the main path three clouds below the moon.
    cloud(1100, 2495, 95);
    cloud(955, 2592, 100);
    cloud(1100, 2689, 95);
    cloud(955, 2786, 100);
    cloud(1100, 2883, 95);
    cloud(950, 2980, 100);

    // The third way: 고원길. From the mesa's flat top, lanterns and clouds
    // swing out to the right and come back to the moon's right horn.
    rect('stone', 1300, 2396, 110, 86, { sub: 'altar' });
    rect('lamp', 1440, 2483, 110, 84, { mu: paper });
    rect('lamp', 1580, 2569, 110, 84, { mu: paper });
    rect('kite', 1720, 2656, 130, 100, { hue: 1, mu: paper });
    rect('lamp', 1550, 2742, 110, 84, { mu: paper });
    cloud(1400, 2829, 130);
    cloud(1240, 2915, 130);
    cloud(1415, 3002, 140);
    cloud(1565, 3086, 135);
    cloud(1360, 3170, 150);
    cloud(1200, 3262, 100);

    // False steps. They look like the real thing, hold for a breath when
    // touched, then drop. Each sits where the way seems to go on.
    rect('branch', 0, 1275, 150, 24, { tree: 'persimmon', trap: true });
    rect('lamp', 30, 2040, 110, 84, { mu: paper, trap: true });
    var fake = cloud(-150, 2885, 145); fake.trap = true;

    // The moon: a crescent lying on its back, like a bowl.
    function crescent(M, opt) {
      var mp = [], i, a;
      for (i = 0; i <= 28; i++) {
        a = (200 + (140 * i) / 28) * Math.PI / 180;
        mp.push([M.cx + Math.cos(a) * M.R, M.cy + Math.sin(a) * M.R]);
      }
      for (i = 1; i < 28; i++) {
        a = (322.9 - (105.8 * i) / 28) * Math.PI / 180;
        mp.push([M.icx + Math.cos(a) * M.ir, M.icy + Math.sin(a) * M.ir]);
      }
      return add('moon', mp, opt);
    }
    crescent(MOON, { mu: 0.2 });

    // Above the moon: 1,864 m of steps laid out by planUpper, then the same
    // three clouds and the same crescent as below, far overhead.
    var U = UPPER, k, q, made;
    for (k = 0; k < U.plats.length; k++) {
      q = U.plats[k];
      if (q.virtual) continue;                       // a place on a slope, which is built as one piece below
      if (q.kind === 'cloud') made = cloud(q.x, q.top, q.w);
      else made = rect(q.kind === 'meteor' ? 'stone' : q.kind, q.x, q.top, q.w, q.t, q.opt);
      if (q.trap) made.trap = true;
    }
    for (k = 0; k < U.extras.length; k++) {
      q = U.extras[k];
      if (q.poly) add(q.kind, q.poly, q.opt); else rect(q.kind, q.x, q.top, q.w, q.t, q.opt);
    }
    crescent(END, { mu: 0.2, sub: 'end' });

    for (k = 0; k < polys.length; k++) addPegs(polys[k]);

    // Index by height so a step only looks at what is near the rabbit.
    var bands = [], bi;
    for (k = 0; k < polys.length; k++) {
      q = polys[k];
      var b0 = Math.max(0, Math.floor((-q.maxY - 260) / BAND)), b1 = Math.floor((-q.minY + 260) / BAND);
      for (bi = b0; bi <= b1; bi++) (bands[bi] || (bands[bi] = [])).push(q);
    }
    polys.bands = bands;
    polys.none = [];

    return polys;
  }

  // ----------------------------------------------------------------- pegs

  // Rows of pegs along every upward-facing stretch of a shape. Only the
  // pestle's head meets them (the rabbit passes through), so they change
  // nothing about where the rabbit can stand: they are what the pestle holds
  // on to, now that it does not grip. poly.tip is the outline the pestle
  // collides with, pegs included; poly.pegs lists them for drawing.
  function addPegs(poly) {
    var pts = poly.pts, n, i, j, edges = [], first = -1;
    if (poly.kind === 'cloud') {
      // To the pestle a cloud's top is square at the ends, so that its first
      // peg stands right at the end and not a corner's width in from it.
      var sq = [], cl = false, cr = false;
      for (i = 0; i < pts.length; i++) {
        var c = pts[i];
        if (c.y < poly.minY + 12.5 && c.x < poly.minX + 12.5) { if (!cl) { sq.push({ x: poly.minX, y: poly.minY }); cl = true; } }
        else if (c.y < poly.minY + 12.5 && c.x > poly.maxX - 12.5) { if (!cr) { sq.push({ x: poly.maxX, y: poly.minY }); cr = true; } }
        else sq.push(c);
      }
      pts = sq;
    }
    n = pts.length;
    for (i = 0; i < n; i++) {
      var a = pts[i], b = pts[(i + 1) % n], dx = b.x - a.x, dy = b.y - a.y, len = Math.sqrt(dx * dx + dy * dy);
      var e = { a: a, len: len, tx: 0, ty: 0, nx: 0, ny: 0, top: false, at: [] };
      if (len > 1e-6) {
        e.tx = dx / len; e.ty = dy / len; e.nx = e.ty; e.ny = -e.tx;
        if (inside(poly, (a.x + b.x) / 2 + e.nx * 1.5, (a.y + b.y) / 2 + e.ny * 1.5)) { e.nx = -e.nx; e.ny = -e.ny; }
        e.top = e.ny < -0.72;
      }
      if (!e.top && first < 0) first = i;
      edges.push(e);
    }
    if (first < 0) return;
    // runs: neighbouring upward-facing edges that carry on in nearly the same direction
    var run = [], total = 0, any = false;
    function close() {
      // rounded corners are made of short edges: the row starts where the flat does
      while (run.length && run[0].len < 8) { total -= run[0].len; run.shift(); }
      while (run.length && run[run.length - 1].len < 8) { total -= run[run.length - 1].len; run.pop(); }
      if (total >= 30) {
        // the first and last peg stand flush with the ends, so a ledge always has a lip to catch
        var hw = C.PEG_W / 2, cnt = Math.max(1, Math.floor((total - 2 * hw) / C.PEG_EVERY));
        for (var q = 0; q <= cnt; q++) {
          var at = hw + (q * (total - 2 * hw)) / cnt, r = 0;
          while (r < run.length - 1 && at > run[r].len) { at -= run[r].len; r++; }
          if (run[r].len < 8) continue;
          run[r].at.push(Math.max(hw, Math.min(run[r].len - hw, at)));
          any = true;
        }
      }
      run = []; total = 0;
    }
    for (j = 1; j <= n; j++) {
      var ed = edges[(first + j) % n];
      if (!ed.top) { close(); continue; }
      if (run.length) {
        var pv = run[run.length - 1];
        if (pv.tx * ed.tx + pv.ty * ed.ty < 0.978) close();
      }
      run.push(ed); total += ed.len;
    }
    close();
    if (!any) return;
    var out = [], pegs = [], H = C.PEG_H, hw = C.PEG_W / 2;
    var minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    function put(x, y) {
      out.push({ x: x, y: y });
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
    for (i = 0; i < n; i++) {
      var g = edges[i];
      put(g.a.x, g.a.y);
      g.at.sort(function (u, v) { return u - v; });
      for (j = 0; j < g.at.length; j++) {
        var cx = g.a.x + g.tx * g.at[j], cy = g.a.y + g.ty * g.at[j];
        put(cx - g.tx * hw, cy - g.ty * hw);
        put(cx - g.tx * hw + g.nx * H, cy - g.ty * hw + g.ny * H);
        put(cx + g.tx * hw + g.nx * H, cy + g.ty * hw + g.ny * H);
        put(cx + g.tx * hw, cy + g.ty * hw);
        pegs.push({ x: cx, y: cy, tx: g.tx, ty: g.ty, nx: g.nx, ny: g.ny });
      }
    }
    poly.tip = { kind: poly.kind, id: poly.id, trap: poly.trap, mu: poly.mu, pts: out, minX: minX, maxX: maxX, minY: minY, maxY: maxY };
    poly.pegs = pegs;
  }

  // ------------------------------------------------------------- geometry

  var _c = { x: 0, y: 0, d2: 0 };

  function closest(poly, px, py) {
    var pts = poly.pts, best = Infinity, bx = 0, by = 0;
    for (var i = 0, n = pts.length, j = n - 1; i < n; j = i++) {
      var ax = pts[j].x, ay = pts[j].y, ex = pts[i].x - ax, ey = pts[i].y - ay;
      var t = ((px - ax) * ex + (py - ay) * ey) / (ex * ex + ey * ey);
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      var cx = ax + ex * t, cy = ay + ey * t;
      var d = (px - cx) * (px - cx) + (py - cy) * (py - cy);
      if (d < best) { best = d; bx = cx; by = cy; }
    }
    _c.x = bx; _c.y = by; _c.d2 = best;
  }

  function inside(poly, px, py) {
    var pts = poly.pts, c = false;
    for (var i = 0, n = pts.length, j = n - 1; i < n; j = i++) {
      var yi = pts[i].y, yj = pts[j].y;
      if ((yi > py) !== (yj > py) && px < ((pts[j].x - pts[i].x) * (py - yi)) / (yj - yi) + pts[i].x) c = !c;
    }
    return c;
  }

  // Move circle p out of every polygon it overlaps. Calls hit(nx, ny, poly)
  // for each push, with the normal pointing out of the terrain.
  // While a step is running, _traps is that state's record of false steps
  // that have been touched (poly id -> seconds since). One that has dropped
  // is not there to be hit; touching one that has not starts its clock.
  var _traps = null;
  var _tipMode = false;          // true while it is the pestle's head being moved: then pegs count
  function pushCircle(p, r, polys, hit) {
    var any = false;
    for (var it = 0; it < 3; it++) {
      var moved = false;
      for (var k = 0; k < polys.length; k++) {
        var poly = polys[k];
        if (_tipMode && poly.tip) poly = poly.tip;
        if (p.x + r < poly.minX || p.x - r > poly.maxX || p.y + r < poly.minY || p.y - r > poly.maxY) continue;
        if (poly.trap && _traps && _traps[poly.id] > C.TRAP_HOLD) continue;
        closest(poly, p.x, p.y);
        var ins = inside(poly, p.x, p.y);
        if (!ins && _c.d2 >= r * r) continue;
        if (poly.trap && _traps && _traps[poly.id] === undefined) { _traps[poly.id] = 0; _traps.hit = true; }
        var d = Math.sqrt(_c.d2), nx, ny;
        if (d < 1e-6) { nx = 0; ny = -1; }
        else if (ins) { nx = (_c.x - p.x) / d; ny = (_c.y - p.y) / d; }
        else { nx = (p.x - _c.x) / d; ny = (p.y - _c.y) / d; }
        p.x = _c.x + nx * r;
        p.y = _c.y + ny * r;
        if (hit) hit(nx, ny, poly);
        any = moved = true;
      }
      if (!moved) break;
    }
    return any;
  }

  // Is circle p resting against terrain? Leaves the outward normal in _n.
  var _n = { x: 0, y: -1 };
  function touching(p, r, polys) {
    var best = Infinity, reach = r + 0.6;
    for (var k = 0; k < polys.length; k++) {
      var poly = polys[k];
      if (_tipMode && poly.tip) poly = poly.tip;
      if (p.x + reach < poly.minX || p.x - reach > poly.maxX || p.y + reach < poly.minY || p.y - reach > poly.maxY) continue;
      if (poly.trap && _traps && _traps[poly.id] > C.TRAP_HOLD) continue;
      closest(poly, p.x, p.y);
      if (_c.d2 >= reach * reach || _c.d2 >= best || _c.d2 < 1e-9) continue;
      if (poly.trap && _traps && _traps[poly.id] === undefined) { _traps[poly.id] = 0; _traps.hit = true; }
      var d = Math.sqrt(_c.d2);
      best = _c.d2;
      _n.x = (p.x - _c.x) / d; _n.y = (p.y - _c.y) / d;
    }
    return best < Infinity;
  }

  // ---------------------------------------------------------------- state

  function newState(x, h) {
    if (x === undefined) { x = START.x; h = START.h; }
    return {
      x: x, y: -h, vx: 0, vy: 0,
      dx: 60, dy: -50,              // current pestle offset from the body
      tx: x + 60, ty: -h - 50,      // tip position in the world
      tipContact: false, ex: 0, ey: 0, nx: 0, ny: -1,
      ground: false,
      tipHit: 0, bodyHit: 0,        // strongest impacts since last cleared (for sound)
      knock: 0,                     // seconds left in which a wall can catch the shoved rabbit
      numb: 0,                      // seconds left in which the pestle cannot push (just been hit)
      stuck: 0, stuckT: 0,          // pestle travel still needed to work free of a wall, and time spent there
      stuckNx: 0, stuckNy: 0,       // which way is out of that wall
      wedged: false, freed: false,  // one-shot events for the game to read and clear
      traps: {}, trapHit: false     // false steps touched (id -> seconds since), and a one-shot event
    };
  }

  // Something shoves the rabbit: it loses its grip for a moment and goes flying.
  function knock(s, vx, vy) {
    s.vx = vx; s.vy = vy;
    s.knock = C.KNOCK_TIME;
    s.numb = 0.35;
    s.tipContact = false; s.ex = 0; s.ey = 0;
  }

  var _tip = { x: 0, y: 0 };
  var _body = { x: 0, y: 0 };

  // Advance one fixed step. (aimX, aimY) is where the player wants the tip,
  // as an offset from the body centre.
  function step(s, all, aimX, aimY) {
    var tr = s.traps, id;
    for (id in tr) {
      tr[id] += C.DT;
      if (tr[id] > C.TRAP_BACK) {                     // back in place, unless the rabbit is where it goes
        var tp = all[id];
        if (s.x < tp.minX - 70 || s.x > tp.maxX + 70 || s.y < tp.minY - 70 || s.y > tp.maxY + 70) delete tr[id];
      }
    }
    _traps = tr; _tipMode = true;
    advance(s, all.bands ? all.bands[Math.max(0, Math.floor(-s.y / BAND))] || all.none : all, aimX, aimY);
    _traps = null; _tipMode = false;
    if (tr.hit) { delete tr.hit; s.trapHit = true; }
  }

  function advance(s, polys, aimX, aimY) {
    var dt = C.DT;

    // 1. The pestle offset chases the aim at a limited speed.
    var al = Math.sqrt(aimX * aimX + aimY * aimY);
    if (al < 1e-6) { aimX = s.dx; aimY = s.dy; al = Math.sqrt(aimX * aimX + aimY * aimY); }
    var cl = al < C.POLE_MIN ? C.POLE_MIN : al > C.POLE_MAX ? C.POLE_MAX : al;
    aimX *= cl / al; aimY *= cl / al;
    var f = 1 - Math.exp(-C.TIP_FOLLOW * dt);
    var mx = (aimX - s.dx) * f, my = (aimY - s.dy) * f;
    var ml = Math.sqrt(mx * mx + my * my), cap = (s.tipContact ? C.TIP_SPEED_LOAD : C.TIP_SPEED) * dt;
    if (ml > cap) { mx *= cap / ml; my *= cap / ml; ml = cap; }
    s.dx += mx; s.dy += my;
    var waggle = ml;
    var dl = Math.sqrt(s.dx * s.dx + s.dy * s.dy);
    if (dl < 1e-6) { s.dx = C.POLE_MIN; s.dy = 0; dl = C.POLE_MIN; }
    cl = dl < C.POLE_MIN ? C.POLE_MIN : dl > C.POLE_MAX ? C.POLE_MAX : dl;
    s.dx *= cl / dl; s.dy *= cl / dl;
    var Dx = s.x + s.dx, Dy = s.y + s.dy;

    // 2. A tip that is already resting on terrain slides along it toward
    //    where the hand wants it. TIP_MU is zero, so nothing holds it but
    //    the shape of the terrain: in practice, the pegs.
    _tip.x = s.tx; _tip.y = s.ty;
    var contact = false, free = true, i;
    if (s.tipContact) {
      var e0x = _tip.x - Dx, e0y = _tip.y - Dy;
      var en = e0x * s.nx + e0y * s.ny;
      if (en > 0) {
        var etx = e0x - en * s.nx, ety = e0y - en * s.ny;
        var etl = Math.sqrt(etx * etx + ety * ety), lim = C.TIP_MU * en;
        if (etl > lim) {
          var slide = etl - lim;
          if (slide > 12) slide = 12;
          // in short hops, so that a peg stops it and is not stepped through
          for (var left = slide; left > 0; left -= 2) {
            var hop = left < 2 ? left : 2, bx = _tip.x, by = _tip.y;
            _tip.x -= (etx / etl) * hop; _tip.y -= (ety / etl) * hop;
            if (pushCircle(_tip, C.TIP_R, polys, null) &&
                (_tip.x - bx) * (_tip.x - bx) + (_tip.y - by) * (_tip.y - by) < 0.25) break;
          }
        }
        if (touching(_tip, C.TIP_R, polys)) {
          contact = true; free = false;
          s.nx = _n.x; s.ny = _n.y;
        }
      }
    }

    // 3. Otherwise it travels toward the wanted spot and stops where it lands.
    if (free) {
      for (i = 0; i < 16; i++) {
        var ddx = Dx - _tip.x, ddy = Dy - _tip.y, d = Math.sqrt(ddx * ddx + ddy * ddy);
        if (d < 0.01) { _tip.x = Dx; _tip.y = Dy; break; }
        var st = d < 7 ? d : 7;
        _tip.x += (ddx / d) * st; _tip.y += (ddy / d) * st;
        if (pushCircle(_tip, C.TIP_R, polys, null)) {
          if (touching(_tip, C.TIP_R, polys)) { contact = true; s.nx = _n.x; s.ny = _n.y; }
          break;
        }
      }
    }
    // Arms only stretch so far: past that the tip is dragged along behind.
    var rx = _tip.x - s.x, ry = _tip.y - s.y, rl = Math.sqrt(rx * rx + ry * ry), rmax = C.POLE_MAX * 1.3;
    if (rl > rmax) {
      _tip.x = s.x + (rx / rl) * rmax; _tip.y = s.y + (ry / rl) * rmax;
      pushCircle(_tip, C.TIP_R, polys, null);
      contact = touching(_tip, C.TIP_R, polys);
      if (contact) { s.nx = _n.x; s.ny = _n.y; }
    }

    // 4. Whatever the tip could not travel becomes a push on the rabbit.
    var ax = 0, ay = 0;
    if (contact) {
      var ex = _tip.x - Dx, ey = _tip.y - Dy;
      ax = C.K * ex; ay = C.K * ey;
      if (s.tipContact) {
        ax += (C.DAMP * (ex - s.ex)) / dt;
        ay += (C.DAMP * (ey - s.ey)) / dt;
      } else {
        var hx = (_tip.x - s.tx) / dt, hy = (_tip.y - s.ty) / dt, hv = Math.sqrt(hx * hx + hy * hy);
        if (hv > s.tipHit) s.tipHit = hv;
      }
      var am = Math.sqrt(ax * ax + ay * ay);
      if (am > C.A_MAX) { ax *= C.A_MAX / am; ay *= C.A_MAX / am; }
      s.ex = ex; s.ey = ey;
    } else {
      s.ex = 0; s.ey = 0;
    }
    s.tipContact = contact;
    s.tx = _tip.x; s.ty = _tip.y;

    // Wedged in a wall: nothing moves the rabbit until the pestle has been
    // waggled enough (or the wall gets bored and lets go).
    if (s.stuck > 0) {
      s.vx = 0; s.vy = 0; s.ground = false;
      s.stuck -= waggle; s.stuckT += dt;
      if (s.stuck <= 0 || s.stuckT > C.WEDGE_MAX) {
        // It comes out the way a stuck body leaves a broken solver: thrown,
        // never twice at the same speed.
        var jolt = Math.abs(Math.sin(s.stuckT * 91.7 + s.x * 0.37) * 43758.5453) % 1;
        s.stuck = 0; s.knock = 0; s.freed = true;
        s.vx = s.stuckNx * (240 + jolt * 420); s.vy = -(180 + (1 - jolt) * 460);
      }
      return;
    }
    if (s.knock > 0) s.knock -= dt;
    if (s.numb > 0) { s.numb -= dt; ax = 0; ay = 0; }

    // 5. Move the rabbit and keep it out of the terrain.
    s.vx += ax * dt;
    s.vy += (C.G + ay) * dt;
    var sp = Math.sqrt(s.vx * s.vx + s.vy * s.vy);
    if (sp > C.V_MAX) { s.vx *= C.V_MAX / sp; s.vy *= C.V_MAX / sp; }
    _body.x = s.x + s.vx * dt;
    _body.y = s.y + s.vy * dt;
    s.ground = false;
    _tipMode = false;                                 // from here on it is the rabbit that is moved
    var wedge = false;
    pushCircle(_body, C.BODY_R, polys, function (nx, ny, poly) {
      var vn = s.vx * nx + s.vy * ny;
      if (s.knock > 0 && -vn > C.WEDGE_SPEED && (nx > 0.8 || nx < -0.8) && HARD[poly.kind]) {
        wedge = true; s.stuckNx = nx; s.stuckNy = ny;
      }
      if (vn < 0) {
        s.vx -= vn * nx; s.vy -= vn * ny;
        var tx = -ny, ty = nx, vt = s.vx * tx + s.vy * ty, maxF = -vn * poly.mu;
        var fr = vt > maxF ? maxF : vt < -maxF ? -maxF : vt;
        s.vx -= fr * tx; s.vy -= fr * ty;
        if (-vn > s.bodyHit) s.bodyHit = -vn;
      }
      if (ny < -0.5) s.ground = true;
    });
    s.x = _body.x; s.y = _body.y;
    if (wedge) {
      s.stuck = C.WEDGE_NEED; s.stuckT = 0; s.wedged = true;
      s.vx = 0; s.vy = 0; s.knock = 0;
    }
  }

  function inBowl(s, M) {
    var h = -s.y;
    return Math.abs(s.x - M.cx) < 100 && h > M.floor + 8 && h < M.floor + 64 &&
      s.vx * s.vx + s.vy * s.vy < 80 * 80;
  }
  function atMoon(s) { return inBowl(s, MOON); }     // the checkpoint, 108 m
  function hasWon(s) { return inBowl(s, END); }      // the real moon, 1972 m

  function zoneAt(h) {
    var z = 0;
    for (var i = 0; i < ZONES.length; i++) if (h >= ZONES[i].from) z = i;
    return z;
  }

  var Sim = {
    C: C, ZONES: ZONES, MOON: MOON, END: END, END_M: END_M, LIFT: LIFT, UPPER: UPPER,
    CHECKPOINTS: CHECKPOINTS, CP_DROP: CP_DROP,
    START: START, WORLD: WORLD, MESA: MESA,
    makeLevel: makeLevel, newState: newState, step: step, knock: knock,
    atMoon: atMoon, hasWon: hasWon, zoneAt: zoneAt, pushCircle: pushCircle
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Sim;
  else root.Sim = Sim;
})(typeof self !== 'undefined' ? self : this);
