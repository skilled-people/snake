/*
 * sim.js: physics and level for 달토끼 귀가길. No DOM here, so the same file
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
    TIP_MU: 0.92,    // pestle grip on terrain
    BODY_MU: 0.48,   // default rabbit friction on terrain
    V_MAX: 1900,     // speed cap
    KNOCK_TIME: 2.5, // how long after a shove a hard wall can still catch the rabbit
    WEDGE_SPEED: 260,// hitting a wall faster than this while shoved wedges the rabbit in
    WEDGE_NEED: 1000,// how far the pestle must be waggled to work free
    WEDGE_MAX: 6,    // ...or how long until the wall lets go by itself, seconds
    DT: 1 / 240,     // fixed physics step
    UNITS_PER_M: 30
  };

  var ZONES = [
    { name: '벼랑 아래', from: 0 },
    { name: '기와집', from: 660 },
    { name: '돌탑', from: 1240 },
    { name: '연과 풍등', from: 1650 },
    { name: '구름길', from: 2400 },
    { name: '달', from: 3200 }
  ];

  var MOON = { cx: 1000, cy: 3400, R: 190, icx: 1000, icy: 3470, ir: 223.8, floor: 3246 };
  var START = { x: 200, h: 22 };
  // The world's side walls. The right-hand cliff is a mesa: below its top the
  // world ends at x = 1200, above it the sky opens out to WORLD.maxX.
  var WORLD = { minX: -500, maxX: 1900 };
  var MESA = { x: 1200, top: 2310 };
  // Only these catch a shoved rabbit. Paper, clouds and birds are too soft.
  var HARD = { cliff: true, wall: true, rock: true, stone: true };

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
    rect('cliff', WORLD.minX - 400, 4800, 400, 5200);
    rect('cliff', MESA.x, MESA.top, WORLD.maxX - MESA.x + 400, MESA.top + 400, { sub: 'mesa' });
    rect('cliff', WORLD.maxX, 4800, 400, 4800 - MESA.top);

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

    // The moon: a crescent lying on its back, like a bowl.
    var mp = [], i, a;
    for (i = 0; i <= 28; i++) {
      a = (200 + (140 * i) / 28) * Math.PI / 180;
      mp.push([MOON.cx + Math.cos(a) * MOON.R, MOON.cy + Math.sin(a) * MOON.R]);
    }
    for (i = 1; i < 28; i++) {
      a = (322.9 - (105.8 * i) / 28) * Math.PI / 180;
      mp.push([MOON.icx + Math.cos(a) * MOON.ir, MOON.icy + Math.sin(a) * MOON.ir]);
    }
    add('moon', mp, { mu: 0.2 });

    return polys;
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
  function pushCircle(p, r, polys, hit) {
    var any = false;
    for (var it = 0; it < 3; it++) {
      var moved = false;
      for (var k = 0; k < polys.length; k++) {
        var poly = polys[k];
        if (p.x + r < poly.minX || p.x - r > poly.maxX || p.y + r < poly.minY || p.y - r > poly.maxY) continue;
        closest(poly, p.x, p.y);
        var ins = inside(poly, p.x, p.y);
        if (!ins && _c.d2 >= r * r) continue;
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
      if (p.x + reach < poly.minX || p.x - reach > poly.maxX || p.y + reach < poly.minY || p.y - reach > poly.maxY) continue;
      closest(poly, p.x, p.y);
      if (_c.d2 >= reach * reach || _c.d2 >= best || _c.d2 < 1e-9) continue;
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
      wedged: false, freed: false   // one-shot events for the game to read and clear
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
  function step(s, polys, aimX, aimY) {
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

    // 2. A tip that is already resting on terrain either holds or slides.
    //    Grip follows Coulomb friction: the harder the tip is pressed into
    //    the surface, the more sideways pull it can take before it slides.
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
          _tip.x -= (etx / etl) * slide; _tip.y -= (ety / etl) * slide;
          pushCircle(_tip, C.TIP_R, polys, null);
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

  function hasWon(s) {
    var h = -s.y;
    return Math.abs(s.x - MOON.cx) < 100 && h > MOON.floor + 8 && h < MOON.floor + 64 &&
      s.vx * s.vx + s.vy * s.vy < 80 * 80;
  }

  function zoneAt(h) {
    var z = 0;
    for (var i = 0; i < ZONES.length; i++) if (h >= ZONES[i].from) z = i;
    return z;
  }

  var Sim = {
    C: C, ZONES: ZONES, MOON: MOON, START: START, WORLD: WORLD, MESA: MESA,
    makeLevel: makeLevel, newState: newState, step: step, knock: knock,
    hasWon: hasWon, zoneAt: zoneAt, pushCircle: pushCircle
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Sim;
  else root.Sim = Sim;
})(typeof self !== 'undefined' ? self : this);
