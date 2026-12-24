/*
 * game.js: drawing, input, sound, saving and HUD for 토끼탈 퇴근길.
 * All physics and the level live in sim.js.
 */
(function () {
  'use strict';

  var Sim = window.Sim, C = Sim.C;
  var polys = Sim.makeLevel();
  var TOP_H = Sim.MOON.floor + C.BODY_R;      // resting height in the moon's bowl
  var CPS = Sim.CHECKPOINTS, MOON_CP = 0;
  while (!CPS[MOON_CP].moon) MOON_CP++;
  var SAVE_KEY = 'moonrabbit.save.v1';
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  var $ = function (id) { return document.getElementById(id); };
  var canvas = $('view'), ctx = canvas.getContext('2d');

  // ------------------------------------------------------------ game state

  var s = Sim.newState();
  var game = { t: 0, best: 0, falls: 0, won: false, cp: false, cpN: 0, sound: true, zoneSeen: 0 };   // cpN: checkpoints reached; cp: the moon is one of them
  var running = false;          // false while a card covers the scene
  var restH = C.BODY_R;         // height of the last place the rabbit stood still
  var cam = { x: 600, y: -200 };
  var W = 0, H = 0, sc = 1, dpr = 1;
  var pointer = { x: 0, y: 0, known: false, touch: false };
  var aim = { x: 60, y: -50 };
  var ear = 0, earV = 0, look = 1, squash = 0;
  var particles = [];
  var nowT = 0;                 // seconds, for things that blink and bob
  var pigeon = null;            // the one pigeon, when it is about
  var pigeonGate = 260;         // the height at which the next one turns up
  var spin = 0;                 // the rabbit tumbles while it is flying from a shove
  var buzz = 0, frameNo = 0;
  var keys = {}, keyMode = false;   // arrow keys / WASD steer the pestle when there is no mouse

  // What the player can change about the rabbit. `a`/`b` are light and shade.
  var LOOK_KEY = 'moonrabbit.look.v1';
  var LOOKS = {
    fur: { label: '털 색', swatch: true, items: [
      { id: 'white', name: '흰눈', a: '#fffdf6', b: '#ddd9e6', eye: '#1a2150', inner: '#e7a3ab' },
      { id: 'cream', name: '인절미', a: '#fff1cf', b: '#e3c995', eye: '#1a2150', inner: '#e7a3ab' },
      { id: 'grey', name: '잿빛', a: '#d3d8e8', b: '#8f96b3', eye: '#1a2150', inner: '#e7a3ab' },
      { id: 'brown', name: '밤색', a: '#deb991', b: '#a17a55', eye: '#2a1c1c', inner: '#f1c3b4' },
      { id: 'pink', name: '진달래', a: '#ffe1e8', b: '#eaa9bd', eye: '#1a2150', inner: '#d9788c' },
      { id: 'sky', name: '하늘', a: '#dcedff', b: '#9cbfe6', eye: '#1a2150', inner: '#e7a3ab' },
      { id: 'ink', name: '먹', a: '#5a5a7a', b: '#26263e', eye: '#f6e3a1', inner: '#b98a9a' }
    ] },
    ears: { label: '귀', items: [
      { id: 'long', name: '쫑긋' }, { id: 'lop', name: '축 처진' }, { id: 'short', name: '짧은' }
    ] },
    face: { label: '표정', items: [
      { id: 'dot', name: '말똥말똥' }, { id: 'smile', name: '방긋' }, { id: 'sleepy', name: '졸린' }, { id: 'spark', name: '반짝' }
    ] },
    extra: { label: '장식', items: [
      { id: 'none', name: '없음' }, { id: 'scarf', name: '목도리' }, { id: 'ribbon', name: '리본' },
      { id: 'gat', name: '갓' }, { id: 'glasses', name: '안경' }
    ] },
    pestle: { label: '막대', swatch: true, items: [
      { id: 'wood', name: '나무', a: '#c79a66', b: '#8a6240' },
      { id: 'bamboo', name: '대나무', a: '#9cc873', b: '#4f7d4a' },
      { id: 'gold', name: '금', a: '#f6d76a', b: '#b8902f' },
      { id: 'jade', name: '옥', a: '#9fe0cf', b: '#4a9a8a' },
      { id: 'ink', name: '먹', a: '#6a6796', b: '#2a2440' }
    ] }
  };
  var skin = { fur: 'white', ears: 'long', face: 'dot', extra: 'none', pestle: 'wood' };

  function lookItem(group, id) {
    var items = LOOKS[group].items;
    for (var i = 0; i < items.length; i++) if (items[i].id === id) return items[i];
    return items[0];
  }
  function setSkin(d) {
    if (!d || typeof d !== 'object') return;
    for (var g in LOOKS) if (typeof d[g] === 'string') skin[g] = lookItem(g, d[g]).id;
  }
  // A picture the player uploads is worn on the rabbit's round body. It is
  // shrunk in the browser and kept only in this browser's storage.
  var PHOTO_KEY = 'moonrabbit.photo.v1';
  var photo = { src: null, zoom: 1, ox: 0, oy: 0, face: false };
  var photoImg = null;            // an <img> or <canvas> ready to draw, or null

  function clampPhoto() {
    photo.zoom = Math.max(1, Math.min(3, +photo.zoom || 1));
    if (!photoImg) return;
    var w = photoImg.naturalWidth || photoImg.width, h = photoImg.naturalHeight || photoImg.height, m = Math.min(w, h) || 1;
    var limX = (w / m) * photo.zoom - 1, limY = (h / m) * photo.zoom - 1;   // in body radii
    photo.ox = Math.max(-limX, Math.min(limX, +photo.ox || 0));
    photo.oy = Math.max(-limY, Math.min(limY, +photo.oy || 0));
  }
  function savePhoto() {
    try {
      if (photo.src) localStorage.setItem(PHOTO_KEY, JSON.stringify(photo));
      else localStorage.removeItem(PHOTO_KEY);
      return true;
    } catch (e) { return false; }
  }
  function loadPhoto() {
    var d = null;
    try { d = JSON.parse(localStorage.getItem(PHOTO_KEY) || 'null'); } catch (e) { d = null; }
    if (!d || typeof d.src !== 'string' || d.src.indexOf('data:image/') !== 0) return;
    var img = new Image();
    img.onload = function () {
      photo = { src: d.src, zoom: d.zoom, ox: d.ox, oy: d.oy, face: !!d.face };
      photoImg = img; clampPhoto();
      if (!$('dress').hidden) syncDress();
    };
    img.src = d.src;
  }
  function photoMsg(text) { $('photoMsg').textContent = text; }

  function readPhoto(file) {
    if (!file) return;
    if (file.type && !/^image\//.test(file.type)) { photoMsg('이미지 파일이 아닙니다. PNG, JPG, WEBP, GIF 가운데 골라 주세요.'); return; }
    var url = URL.createObjectURL(file), img = new Image();
    img.onload = function () {
      URL.revokeObjectURL(url);
      var k = Math.min(1, 320 / Math.max(img.naturalWidth, img.naturalHeight));
      var cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.round(img.naturalWidth * k)); cv.height = Math.max(1, Math.round(img.naturalHeight * k));
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
      var data = '';
      try {
        data = cv.toDataURL('image/webp', 0.9);
        if (data.indexOf('data:image/webp') !== 0) data = cv.toDataURL('image/png');
      } catch (e) { data = ''; }
      photo = { src: data || null, zoom: 1, ox: 0, oy: 0, face: photo.face };
      photoImg = cv; clampPhoto();
      photoMsg(data && savePhoto()
        ? '미리보기를 끌어 위치를 맞추고, 크기 막대로 키워 보세요.'
        : '이미지를 입혔지만 이 브라우저에 저장하지는 못했습니다. 새로 고치면 사라집니다.');
      syncDress();
    };
    img.onerror = function () {
      URL.revokeObjectURL(url);
      photoMsg('이 파일은 이미지로 읽을 수 없습니다. 다른 PNG나 JPG를 골라 주세요.');
    };
    img.src = url;
  }

  function saveSkin() {
    try { localStorage.setItem(LOOK_KEY, JSON.stringify(skin)); } catch (e) { /* storage may be unavailable */ }
  }

  function snapshot() {
    return {
      x: s.x, y: s.y, vx: s.vx, vy: s.vy, dx: s.dx, dy: s.dy,
      t: game.t, best: game.best, falls: game.falls, won: game.won, cp: game.cp, cpN: game.cpN, v: 2,
      sound: game.sound, zoneSeen: game.zoneSeen, gate: pigeonGate,
      skin: { fur: skin.fur, ears: skin.ears, face: skin.face, extra: skin.extra, pestle: skin.pestle }
    };
  }

  function restore(d) {
    if (!d || typeof d.x !== 'number' || typeof d.y !== 'number' || !isFinite(d.x + d.y)) return false;
    // The map changes between versions: a saved spot that is now inside
    // something solid is lifted until it is clear.
    var spot = { x: Math.max(Sim.WORLD.minX + C.BODY_R, Math.min(Sim.WORLD.maxX - C.BODY_R, d.x)), y: d.y }, probe = { x: 0, y: 0 };
    for (var up = 0; up < 400; up++) {
      probe.x = spot.x; probe.y = spot.y;
      if (!Sim.pushCircle(probe, C.BODY_R - 2, polys, null)) break;
      spot.y -= 12;
    }
    s = Sim.newState(spot.x, -spot.y);
    s.vx = +d.vx || 0; s.vy = +d.vy || 0;
    if (isFinite(d.dx) && isFinite(d.dy)) { s.dx = d.dx; s.dy = d.dy; s.tx = s.x + s.dx; s.ty = s.y + s.dy; }
    game.t = +d.t || 0; game.best = +d.best || 0; game.falls = d.falls | 0;
    // Before the sky was opened up, reaching the moon was the end. Now it is the checkpoint.
    game.cp = !!d.cp || (d.v !== 2 && !!d.won);
    game.cpN = Math.max(game.cp ? MOON_CP + 1 : 0, Math.min(CPS.length, d.cpN | 0));
    game.cp = game.cpN > MOON_CP;
    game.won = d.v === 2 && !!d.won; game.sound = d.sound !== false; game.zoneSeen = d.zoneSeen | 0;
    restH = -s.y;
    aim.x = s.dx; aim.y = s.dy;
    pigeon = null;
    if (typeof d.gate === 'number' && isFinite(d.gate)) pigeonGate = d.gate; else armPigeon();   // reloading does not put the pigeon off
    return true;
  }

  function save() {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(snapshot())); } catch (e) { /* storage may be unavailable */ }
  }

  function loadSaved() {
    try { return JSON.parse(localStorage.getItem(SAVE_KEY) || 'null'); } catch (e) { return null; }
  }

  function reset() {
    var keepSound = game.sound;
    s = Sim.newState();
    game = { t: 0, best: 0, falls: 0, won: false, cp: false, cpN: 0, sound: keepSound, zoneSeen: 0 };
    restH = C.BODY_R;
    aim.x = 60; aim.y = -50;
    pigeon = null; armPigeon();
    snapCamera();
    save();
  }

  // ----------------------------------------------------------------- sound

  var audio = null;
  function initAudio() {
    if (audio || !game.sound) return;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      audio = new AC();
    } catch (e) { audio = null; }
  }

  function blip(f0, f1, dur, vol, type) {
    if (!audio || !game.sound) return;
    try {
      var t = audio.currentTime, o = audio.createOscillator(), g = audio.createGain();
      o.type = type || 'triangle';
      o.frequency.setValueAtTime(f0, t);
      o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
      g.gain.setValueAtTime(vol, t);
      g.gain.exponentialRampToValueAtTime(0.0005, t + dur);
      o.connect(g); g.connect(audio.destination);
      o.start(t); o.stop(t + dur + 0.02);
    } catch (e) { /* ignore audio hiccups */ }
  }

  function chime(notes) {
    for (var i = 0; i < notes.length; i++) {
      (function (f, d) { setTimeout(function () { blip(f, f, 0.9, 0.07, 'sine'); }, d); })(notes[i], i * 140);
    }
  }

  // ------------------------------------------------------------------ view

  function resize() {
    W = window.innerWidth; H = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
    sc = Math.max(0.4, Math.min(W / 680, H / 600, 1.7));
  }

  function cameraTarget(out) {
    var vw = W / sc, vh = H / sc, pad = 70;
    // Below the mesa's top the world ends at its face; above it the sky opens out.
    var x0 = Sim.WORLD.minX, x1 = -s.y > Sim.MESA.top - 260 ? Sim.WORLD.maxX : Sim.MESA.x;
    var cx = vw >= x1 - x0 + pad * 2 ? (x0 + x1) / 2 : Math.max(x0 - pad + vw / 2, Math.min(x1 + pad - vw / 2, s.x));
    var cy = Math.min(s.y - vh * 0.08, 130 - vh / 2);
    out.x = cx; out.y = cy;
  }

  var _ct = { x: 0, y: 0 };
  function snapCamera() { cameraTarget(_ct); cam.x = _ct.x; cam.y = _ct.y; }

  // --------------------------------------------------------------- pointer

  canvas.addEventListener('pointerdown', function (e) {
    pointer.touch = e.pointerType === 'touch';
    pointer.x = e.clientX; pointer.y = e.clientY; pointer.known = true;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) { /* not fatal */ }
  });
  canvas.addEventListener('pointermove', function (e) {
    if (e.pointerType === 'touch') {
      // Touch drags nudge the aim instead of jumping to the finger.
      if (pointer.known && pointer.touch) {
        aim.x += ((e.clientX - pointer.x) / sc) * 1.5;
        aim.y += ((e.clientY - pointer.y) / sc) * 1.5;
        var l = Math.sqrt(aim.x * aim.x + aim.y * aim.y), m = C.POLE_MAX * 1.15;
        if (l > m) { aim.x *= m / l; aim.y *= m / l; }
      }
      pointer.touch = true;
    } else {
      pointer.touch = false;
      // The mouse takes over again once it really moves. Browsers also send
      // "moves" for a mouse that is lying still, so ignore anything tiny.
      if (keyMode && Math.abs(e.clientX - keyAnchor.x) + Math.abs(e.clientY - keyAnchor.y) > 10) keyMode = false;
    }
    pointer.x = e.clientX; pointer.y = e.clientY; pointer.known = true;
  });

  // Aim keys. A key is recognised by its position on the keyboard, then by the
  // character it types (so WASD still works while typing Korean, where W A S D
  // arrive as ㅈ ㅁ ㄴ ㅇ), then by its old numeric code.
  var DIRS = { left: [-1, 0], right: [1, 0], up: [0, -1], down: [0, 1] };
  var DIR_BY_CODE = { ArrowLeft: 'left', ArrowRight: 'right', ArrowUp: 'up', ArrowDown: 'down', KeyA: 'left', KeyD: 'right', KeyW: 'up', KeyS: 'down' };
  var DIR_BY_KEY = {
    arrowleft: 'left', arrowright: 'right', arrowup: 'up', arrowdown: 'down', left: 'left', right: 'right', up: 'up', down: 'down',
    a: 'left', d: 'right', w: 'up', s: 'down', 'ㅁ': 'left', 'ㅇ': 'right', 'ㅈ': 'up', 'ㅉ': 'up', 'ㄴ': 'down'
  };
  var DIR_BY_NUM = { 37: 'left', 38: 'up', 39: 'right', 40: 'down', 65: 'left', 68: 'right', 87: 'up', 83: 'down' };
  function aimDir(e) {
    return DIR_BY_CODE[e.code] || DIR_BY_KEY[String(e.key || '').toLowerCase()] || DIR_BY_NUM[e.keyCode] || null;
  }
  function keyIs(e, code, latin, jamo) {
    var k = String(e.key || '').toLowerCase();
    return e.code === code || k === latin || k === jamo;
  }
  var keyAnchor = { x: 0, y: 0 };   // where the mouse lay when the keyboard took over

  function clampAim(max) {
    var l = Math.sqrt(aim.x * aim.x + aim.y * aim.y);
    if (l > max) { aim.x *= max / l; aim.y *= max / l; }
  }

  // Held keys slide the aim point around the rabbit. Shift slows it for careful placement.
  function keyAim(dt) {
    var kx = 0, ky = 0;
    for (var d in DIRS) if (keys[d]) { kx += DIRS[d][0]; ky += DIRS[d][1]; }
    if (!kx && !ky) return;
    var l = Math.sqrt(kx * kx + ky * ky), sp = (keys.shift ? 150 : 460) * dt;
    aim.x += (kx / l) * sp; aim.y += (ky / l) * sp;
    clampAim(C.POLE_MAX * 1.05);
  }

  function updateAim() {
    if (pointer.touch || keyMode || !pointer.known) return;
    aim.x = (pointer.x - W / 2) / sc + cam.x - s.x;
    aim.y = (pointer.y - H / 2) / sc + cam.y - s.y;
  }

  // ------------------------------------------------------------- HUD + UI

  var PROVERBS = [
    '원숭이도 나무에서 떨어진다.',
    '일곱 번 넘어져도 여덟 번 일어난다.',
    '급할수록 돌아가라.',
    '천 리 길도 한 걸음부터.',
    '하늘이 무너져도 솟아날 구멍이 있다.',
    '첫술에 배부르랴.',
    '공든 탑이 무너지랴.',
    '비 온 뒤에 땅이 굳어진다.',
    '고생 끝에 낙이 온다.',
    '아는 길도 물어 가라.'
  ];
  var toastTimer = 0, zoneTimer = 0;

  function toast(text) {
    var el = $('toast');
    el.textContent = text;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); }, 4200);
  }

  function announceZone(i) {
    var el = $('zone');
    el.textContent = Sim.ZONES[i].name;
    el.classList.add('show');
    clearTimeout(zoneTimer);
    zoneTimer = setTimeout(function () { el.classList.remove('show'); }, 2600);
  }

  function metres(h) { return Math.max(0, Math.round((h - C.BODY_R) / C.UNITS_PER_M)); }
  function clock(t) {
    var m = Math.floor(t / 60), sec = Math.floor(t % 60);
    return (m < 10 ? '0' : '') + m + ':' + (sec < 10 ? '0' : '') + sec;
  }

  // The rail shows one stretch at a time: the ground to the moon, or, once
  // the rabbit is up there, the moon to the real moon.
  var railTicks = [], MOON_ZONE = 5;
  var RAIL = [
    { lo: 0, hi: TOP_H, z0: 0, z1: MOON_ZONE },
    { lo: Sim.MOON.floor, hi: Sim.END.floor + C.BODY_R, z0: MOON_ZONE, z1: Sim.ZONES.length - 1 }
  ];
  var railPage = -1;
  (function buildRail() {
    var rail = $('rail');
    for (var i = 0; i < Sim.ZONES.length; i++) {
      var t = document.createElement('div'), sp = document.createElement('span');
      t.className = 'tick';
      sp.textContent = Sim.ZONES[i].name;
      t.appendChild(sp); rail.appendChild(t); railTicks.push(t);
    }
  })();
  function setRailPage(pg) {
    if (pg === railPage) return;
    railPage = pg;
    var R = RAIL[pg];
    for (var i = 0, prev = -1; i < railTicks.length; i++) {
      railTicks[i].hidden = i < R.z0 || i > R.z1;
      if (railTicks[i].hidden) continue;
      var from = i === Sim.ZONES.length - 1 ? Sim.END.floor : Sim.ZONES[i].from;
      var at = Math.max(0, Math.min(1, (from - R.lo) / (R.hi - R.lo)));
      if (at < prev + 0.1) at = prev + 0.1;                // keep the labels from sitting on each other
      prev = at;
      railTicks[i].style.bottom = at * 100 + '%';
    }
  }

  var hudCache = {};
  function setText(id, v) { if (hudCache[id] !== v) { hudCache[id] = v; $(id).textContent = v; } }

  function updateHud() {
    var h = -s.y;
    setText('alt', String(metres(h)));
    setText('best', String(metres(game.best)));
    setText('time', clock(game.t));
    setText('falls', String(game.falls));
    setRailPage(game.cp && h > Sim.MOON.floor - 300 ? 1 : 0);
    var R = RAIL[railPage];
    $('railMe').style.bottom = Math.max(0, Math.min(1, (h - C.BODY_R - R.lo) / (R.hi - C.BODY_R - R.lo))) * 100 + '%';
    $('railBest').style.bottom = Math.max(0, Math.min(1, (game.best - C.BODY_R - R.lo) / (R.hi - C.BODY_R - R.lo))) * 100 + '%';
    var z = Sim.zoneAt(h);
    for (var i = 0; i < railTicks.length; i++) railTicks[i].classList.toggle('on', i === z);
  }

  function setSoundButton() {
    $('btnSound').textContent = game.sound ? '소리 켜짐' : '소리 꺼짐';
    $('btnSound').setAttribute('aria-pressed', game.sound ? 'true' : 'false');
  }

  var restartArmed = 0;
  function askRestart() {
    var b = $('btnRestart');
    if (Date.now() < restartArmed) {
      restartArmed = 0; b.textContent = '처음부터'; b.classList.remove('warn');
      reset(); $('ending').hidden = true; running = true;
      toast('다시 벼랑 아래에서 시작합니다.');
      return;
    }
    restartArmed = Date.now() + 3000;
    b.textContent = '정말요? 한 번 더 누르면 맨 아래로';
    b.classList.add('warn');
    setTimeout(function () {
      if (restartArmed && Date.now() >= restartArmed) { restartArmed = 0; b.textContent = '처음부터'; b.classList.remove('warn'); }
    }, 3100);
  }

  function openIntro() {
    var saved = -s.y > C.BODY_R + 30 || game.t > 5;
    $('btnStart').textContent = saved ? '이어서 올라가기 (' + metres(-s.y) + ' m)' : '올라가기';
    $('btnFresh').hidden = !saved;
    $('intro').hidden = false;
    running = false;
  }

  function focusGame() { try { canvas.focus({ preventScroll: true }); } catch (e) { /* older browsers */ } }

  $('btnStart').addEventListener('click', function () {
    $('intro').hidden = true; running = true; initAudio(); focusGame();
    if (game.zoneSeen === 0 && -s.y < 200) announceZone(0);
  });
  $('btnFresh').addEventListener('click', function () {
    reset(); $('intro').hidden = true; running = true; initAudio(); announceZone(0);
  });
  $('btnRestart').addEventListener('click', askRestart);
  $('btnHelp').addEventListener('click', openIntro);
  $('btnSound').addEventListener('click', function () {
    game.sound = !game.sound; setSoundButton(); if (game.sound) initAudio(); save();
  });
  $('btnAgain').addEventListener('click', function () { reset(); $('ending').hidden = true; running = true; announceZone(0); });
  $('btnStay').addEventListener('click', function () { $('ending').hidden = true; running = true; });

  window.addEventListener('keydown', function (e) {
    keys.shift = e.shiftKey;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    var tag = e.target && e.target.tagName;
    if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;   // sliders and pickers keep their own keys
    var dir = aimDir(e);
    if (dir) {
      if (!running) return;                      // leave arrows alone while a card is open
      if (!keyMode) { keyMode = true; keyAnchor.x = pointer.x; keyAnchor.y = pointer.y; clampAim(C.POLE_MAX); }
      keys[dir] = true;
      e.preventDefault();
      return;
    }
    if (e.repeat) return;
    if (keyIs(e, 'KeyR', 'r', 'ㄱ')) askRestart();
    else if (keyIs(e, 'KeyM', 'm', 'ㅡ')) $('btnSound').click();
    else if (keyIs(e, 'KeyC', 'c', 'ㅊ')) { if ($('dress').hidden) openDress(); else closeDress(); }
    else if (e.code === 'Escape' || e.key === 'Escape') {
      if (!$('dress').hidden) closeDress();
      else if ($('intro').hidden) openIntro();
      else $('btnStart').click();
    }
  });
  window.addEventListener('keyup', function (e) { keys.shift = e.shiftKey; var dir = aimDir(e); if (dir) keys[dir] = false; });
  window.addEventListener('blur', function () { keys = {}; });

  // ---------------------------------------------------------- dressing up

  var dressFromIntro = false;

  function renderPreview() {
    var cv = $('preview'), g = cv.getContext('2d'), size = cv.clientWidth || 200, r = Math.min(window.devicePixelRatio || 1, 2);
    if (cv.width !== Math.round(size * r)) { cv.width = cv.height = Math.round(size * r); }
    g.setTransform(r, 0, 0, r, 0, 0);
    g.clearRect(0, 0, size, size);
    var halo = g.createRadialGradient(size / 2, size / 2, 10, size / 2, size / 2, size / 2);
    halo.addColorStop(0, 'rgba(246,227,161,.28)'); halo.addColorStop(1, 'rgba(246,227,161,0)');
    g.fillStyle = halo; g.fillRect(0, 0, size, size);
    g.save();
    g.translate(size * 0.42, size * 0.66); g.scale(size / PREVIEW_UNITS, size / PREVIEW_UNITS);
    drawRabbitOn(g, 0, 0, 30, -27, -0.08, 1, 0);
    g.restore();
  }

  function syncDress() {
    for (var g in LOOKS) {
      for (var i = 0; i < LOOKS[g].items.length; i++) {
        var id = LOOKS[g].items[i].id, b = $('look-' + g + '-' + id);
        if (b) b.setAttribute('aria-pressed', skin[g] === id ? 'true' : 'false');
      }
    }
    var has = !!photoImg;
    $('photoZoom').disabled = !has; $('photoZoom').value = String(photo.zoom);
    $('photoFace').disabled = !has; $('photoFace').checked = !!photo.face;
    $('photoClear').hidden = !has;
    $('preview').style.cursor = has ? 'grab' : 'default';
    renderPreview();
  }

  var PREVIEW_UNITS = 112;        // how many world units the preview shows across

  $('photoFile').addEventListener('change', function () {
    var f = this.files && this.files[0];
    this.value = '';
    readPhoto(f);
  });
  $('photoClear').addEventListener('click', function () {
    photo = { src: null, zoom: 1, ox: 0, oy: 0, face: photo.face }; photoImg = null;
    savePhoto(); photoMsg('이미지를 뺐습니다.'); syncDress();
  });
  $('photoZoom').addEventListener('input', function () { photo.zoom = +this.value; clampPhoto(); renderPreview(); });
  $('photoZoom').addEventListener('change', savePhoto);
  $('photoFace').addEventListener('change', function () { photo.face = this.checked; savePhoto(); renderPreview(); });

  // drag the preview to slide the picture around inside the body
  (function () {
    var cv = $('preview'), drag = null;
    cv.addEventListener('pointerdown', function (e) {
      if (!photoImg) return;
      drag = { x: e.clientX, y: e.clientY };
      try { cv.setPointerCapture(e.pointerId); } catch (err) { /* not fatal */ }
      e.preventDefault();
    });
    cv.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var unit = ((cv.clientWidth || 200) / PREVIEW_UNITS) * C.BODY_R;
      photo.ox += (e.clientX - drag.x) / unit; photo.oy += (e.clientY - drag.y) / unit;
      drag.x = e.clientX; drag.y = e.clientY;
      clampPhoto(); renderPreview();
    });
    function end() { if (drag) { drag = null; savePhoto(); } }
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
  })();

  // a picture can also be dropped anywhere on the card
  $('dress').addEventListener('dragover', function (e) { e.preventDefault(); });
  $('dress').addEventListener('drop', function (e) {
    e.preventDefault();
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (f) readPhoto(f);
  });

  (function buildDress() {
    var host = $('dressOptions');
    Object.keys(LOOKS).forEach(function (g) {
      var group = LOOKS[g], box = document.createElement('div'), lab = document.createElement('div'), row = document.createElement('div');
      box.className = 'opt'; lab.className = 'opt-label'; row.className = 'opt-row';
      lab.textContent = group.label; lab.id = 'look-' + g + '-label';
      row.setAttribute('role', 'group'); row.setAttribute('aria-labelledby', lab.id);
      group.items.forEach(function (it) {
        var b = document.createElement('button');
        b.type = 'button'; b.id = 'look-' + g + '-' + it.id;
        if (group.swatch) {
          b.className = 'swatch'; b.title = it.name; b.setAttribute('aria-label', group.label + ' ' + it.name);
          b.style.background = 'linear-gradient(135deg, ' + it.a + ' 0 50%, ' + it.b + ' 50% 100%)';
        } else {
          b.className = 'chip'; b.textContent = it.name;
        }
        b.addEventListener('click', function () { skin[g] = it.id; saveSkin(); syncDress(); });
        row.appendChild(b);
      });
      box.appendChild(lab); box.appendChild(row); host.appendChild(box);
    });
  })();

  function openDress() {
    if (!$('ending').hidden) return;
    dressFromIntro = !$('intro').hidden;
    $('intro').hidden = true; $('dress').hidden = false;
    running = false; keys = {};
    syncDress();
  }
  function closeDress() {
    $('dress').hidden = true;
    savePhoto();
    if (dressFromIntro) openIntro(); else { running = true; focusGame(); }
  }

  $('btnDress').addEventListener('click', openDress);
  $('btnDressIntro').addEventListener('click', openDress);
  $('btnDressDone').addEventListener('click', closeDress);
  $('btnDressRandom').addEventListener('click', function () {
    for (var g in LOOKS) skin[g] = LOOKS[g].items[Math.floor(Math.random() * LOOKS[g].items.length)].id;
    saveSkin(); syncDress();
  });

  // ------------------------------------------------------------- stepping

  var acc = 0, saveClock = 0;

  function puff(x, y, n, col) {
    if (reduceMotion) return;
    for (var i = 0; i < n && particles.length < 60; i++) {
      var a = Math.PI + Math.random() * Math.PI, v = 20 + Math.random() * 70;
      particles.push({ x: x, y: y, vx: Math.cos(a) * v, vy: Math.sin(a) * v * 0.6, life: 0.5 + Math.random() * 0.3, t: 0, col: col });
    }
  }

  // ---------------------------------------------------------------- pigeon
  //
  // Every so often on the way up a pigeon turns up at the edge of the screen,
  // coos, and flies straight at the rabbit. Hold the pestle out toward it and
  // it is shooed off; otherwise it shoves the rabbit off its perch. The game
  // never says any of this: it is for the player to find out.

  var PIGEON_SPEED = 440;

  function armPigeon() { pigeonGate = Math.max(260, -s.y + 220 + Math.random() * 200); }

  function coo() {
    blip(340, 270, 0.2, 0.07, 'sine');
    setTimeout(function () { blip(300, 235, 0.28, 0.07, 'sine'); }, 210);
  }

  function segDist(px, py, ax, ay, bx, by) {
    var ex = bx - ax, ey = by - ay, l2 = ex * ex + ey * ey || 1;
    var k = ((px - ax) * ex + (py - ay) * ey) / l2;
    k = k < 0 ? 0 : k > 1 ? 1 : k;
    var cx = ax + ex * k - px, cy = ay + ey * k - py;
    return Math.sqrt(cx * cx + cy * cy);
  }

  function perch(p) {
    p.x = cam.x - p.dir * (W / sc / 2 - 54);
    p.y = s.y - 64 + Math.sin(nowT * 5) * 6;
  }

  function tickPigeon(dt, h) {
    if (pigeonGate > h + 420) pigeonGate = h + 420;      // after a fall the next one is never far off
    var p = pigeon;
    if (!p) {
      if (game.won || s.stuck > 0 || h < pigeonGate) return;
      if ((h > 3170 && h < Sim.MOON.floor + 320) || h > Sim.END.floor - 260) return;   // not at either moon
      // more often than not it comes from the side that sends the rabbit at the nearer wall
      var wallR = (h < Sim.MESA.top ? Sim.MESA.x : Sim.WORLD.maxX) - s.x, wallL = s.x - Sim.WORLD.minX;
      var toward = wallR < wallL ? 1 : -1;
      pigeon = p = { phase: 'warn', dir: Math.random() < 0.7 ? toward : -toward, t: 0, x: 0, y: 0, vx: 0, vy: 0 };
      perch(p); coo();
      return;
    }
    p.t += dt;
    if (p.phase === 'warn') {
      perch(p);
      if (p.t > 1.9) { p.phase = 'dive'; p.t = 0; p.vx = p.dir * PIGEON_SPEED; p.vy = 0; coo(); }
      return;
    }
    if (p.phase === 'dive') {
      var dx = s.x - p.x, dy = s.y - p.y, d = Math.sqrt(dx * dx + dy * dy) || 1, k = 1 - Math.exp(-dt * 5);
      p.vx += ((dx / d) * PIGEON_SPEED - p.vx) * k; p.vy += ((dy / d) * PIGEON_SPEED - p.vy) * k;
      p.x += p.vx * dt; p.y += p.vy * dt;
      var px = s.tx - s.x, py = s.ty - s.y, pl = Math.sqrt(px * px + py * py) || 1;
      if (segDist(p.x, p.y, s.x + (px / pl) * 30, s.y + (py / pl) * 30, s.tx, s.ty) < 34) {
        p.phase = 'shooed'; p.t = 0; p.vx = -p.vx * 0.7; p.vy = -260;
        blip(520, 900, 0.12, 0.1, 'triangle');
        puff(p.x, p.y, 8, 'rgba(205,208,228,');
      } else if (d < C.BODY_R + 15) {
        var kd = Math.abs(p.vx) > 40 ? (p.vx > 0 ? 1 : -1) : p.dir;
        Sim.knock(s, kd * 700, -330);
        p.phase = 'leave'; p.t = 0; p.vx = kd * 240; p.vy = -200;
        blip(190, 60, 0.26, 0.2, 'square');
        squash = Math.max(squash, 0.3);
        puff(s.x, s.y, 10, 'rgba(205,208,228,');
      } else if (p.t > 4.5) {
        p.phase = 'leave'; p.t = 0; p.vy = -160;
      }
      return;
    }
    p.vy -= 420 * dt;                                    // off it goes, up and away
    p.x += p.vx * dt; p.y += p.vy * dt;
    if (p.t > 1.8) { pigeon = null; armPigeon(); }
  }

  function tick(dt) {
    if (keyMode) keyAim(dt);
    acc += dt;
    var steps = 0;
    while (acc >= C.DT && steps < 16) {
      updateAim();
      Sim.step(s, polys, aim.x, aim.y);
      acc -= C.DT; steps++;
    }
    if (steps === 16) acc = 0;
    game.t += dt;

    var h = -s.y;
    if (h > game.best) game.best = h;

    // impacts → sound, dust, squash
    if (s.tipHit > 60) {
      var v = Math.min(1, s.tipHit / 900);
      blip(240 + v * 160, 110, 0.07, 0.03 + v * 0.08, 'triangle');
      if (v > 0.25) puff(s.tx, s.ty + C.TIP_R, 3, 'rgba(174,183,220,');
    }
    if (s.bodyHit > 220) {
      var b = Math.min(1, s.bodyHit / 1400);
      blip(120, 45, 0.16, 0.06 + b * 0.16, 'sine');
      squash = Math.max(squash, b * 0.3);
      puff(s.x, s.y + C.BODY_R, 4 + Math.round(b * 6), 'rgba(174,183,220,');
    }
    s.tipHit = 0; s.bodyHit = 0;

    // Hitting a wall after a shove goes wrong, the way a broken physics engine
    // does: the rabbit ends up half inside it, shaking, and nothing says why.
    if (s.wedged) {
      s.wedged = false; buzz = 0;
      blip(70, 1400, 0.05, 0.12, 'square');
    }
    if (s.freed) {
      s.freed = false;
      blip(900, 90, 0.12, 0.12, 'sawtooth');
    }
    if (s.stuck > 0) {
      buzz -= dt;
      if (buzz <= 0) {
        buzz = 0.05 + Math.random() * 0.06;
        var bz = 60 + Math.random() * 900;
        blip(bz, bz, 0.03, 0.035, 'square');
      }
    }
    if (s.knock > 0 && !s.ground) spin += (s.vx > 0 ? 1 : -1) * 11 * dt;
    if (s.trapHit) { s.trapHit = false; blip(520, 180, 0.22, 0.09, 'triangle'); }
    tickPigeon(dt, h);

    // Checkpoints. One counts once the rabbit has come to rest at its height
    // (for the moon: in the bowl). After that, a fall of more than 10 m below
    // the last one ends back on it instead of at the bottom.
    var resting = s.ground && s.vx * s.vx + s.vy * s.vy < 40 * 40, gained = false;
    while (game.cpN < CPS.length && (CPS[game.cpN].moon ? Sim.atMoon(s) : resting && h >= CPS[game.cpN].h - 3)) {
      game.cpN++; gained = true;
    }
    if (gained) {
      if (!game.cp && game.cpN > MOON_CP) {
        game.cp = true;
        toast('옥상 접시에 닿았습니다. 열기구는 ' + Sim.END_M + ' m에 떠 있습니다. 떨어지면 여기로 돌아옵니다.');
      } else {
        toast('가로등이 켜졌습니다. 떨어지면 여기로 돌아옵니다.');
      }
      chime([523, 659, 784]);
      save();
    }
    if (game.cpN > 0 && !game.won && h < CPS[game.cpN - 1].h - Sim.CP_DROP) {
      var back = CPS[game.cpN - 1], tr = s.traps;
      s = Sim.newState(back.x, back.h + 26);
      s.traps = tr;
      aim.x = s.dx; aim.y = s.dy;
      game.falls++; restH = -s.y; h = restH;
      pigeon = null; spin = 0; armPigeon();
      snapCamera();
      blip(90, 700, 0.18, 0.1, 'square');
      toast(PROVERBS[(game.falls - 1) % PROVERBS.length]);
    }

    // falls and new zones are judged where the rabbit comes to rest
    var speed2 = s.vx * s.vx + s.vy * s.vy;
    if (s.ground && speed2 < 40 * 40) {
      if (restH - h > 240 && !game.won) {
        game.falls++;
        toast(PROVERBS[(game.falls - 1) % PROVERBS.length]);
      }
      restH = h;
      var z = Sim.zoneAt(h - C.BODY_R + 2);
      if (z > game.zoneSeen) { game.zoneSeen = z; announceZone(z); chime([660, 880]); }
    }

    if (!game.won && Sim.hasWon(s)) {
      game.won = true; game.cp = true; game.cpN = CPS.length; game.zoneSeen = Sim.ZONES.length - 1;
      $('endTime').textContent = clock(game.t);
      $('endFalls').textContent = String(game.falls);
      $('ending').hidden = false;
      running = false;
      chime([523, 659, 784, 1047]);
      save();
    }

    saveClock += dt;
    if (saveClock > 1.5) { saveClock = 0; save(); }
  }

  // --------------------------------------------------------------- drawing

  function rng(seed) {
    return function () {
      seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
      var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Precompute which edges of each shape face the sky, for moonlit rims.
  function pointIn(pts, px, py) {
    var c = false;
    for (var i = 0, n = pts.length, j = n - 1; i < n; j = i++) {
      if ((pts[i].y > py) !== (pts[j].y > py) && px < ((pts[j].x - pts[i].x) * (py - pts[i].y)) / (pts[j].y - pts[i].y) + pts[i].x) c = !c;
    }
    return c;
  }
  polys.forEach(function (p) {
    p.rim = [];
    for (var i = 0, n = p.pts.length, j = n - 1; i < n; j = i++) {
      var a = p.pts[j], b = p.pts[i], ex = b.x - a.x, ey = b.y - a.y, l = Math.sqrt(ex * ex + ey * ey) || 1;
      var nx = ey / l, ny = -ex / l, mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
      if (pointIn(p.pts, mx + nx * 1.5, my + ny * 1.5)) { nx = -nx; ny = -ny; }
      if (ny < -0.35) p.rim.push(a, b);
    }
  });

  var stars = (function () {
    var r = rng(7), out = [];
    for (var i = 0; i < 170; i++) out.push({ x: r(), y: r(), size: 0.5 + r() * 1.5, ph: r() * 6.28, warm: r() > 0.85 });
    return out;
  })();

  var wallStones = (function () {
    var r = rng(21), out = [], y = 22, row = 0;
    while (y < 230) {
      var hgt = 24 + r() * 12, x = -(row % 2) * 18 - r() * 10;
      while (x < 240) {
        var w = 30 + r() * 26;
        out.push({ x: x, y: y, w: w, h: hgt, tone: r() });
        x += w + 3;
      }
      y += hgt + 3; row++;
    }
    return out;
  })();

  function tracePoly(p) {
    ctx.beginPath();
    ctx.moveTo(p.pts[0].x, p.pts[0].y);
    for (var i = 1; i < p.pts.length; i++) ctx.lineTo(p.pts[i].x, p.pts[i].y);
    ctx.closePath();
  }

  function rim(p, color, width) {
    if (!p.rim.length) return;
    ctx.beginPath();
    for (var i = 0; i < p.rim.length; i += 2) { ctx.moveTo(p.rim[i].x, p.rim[i].y); ctx.lineTo(p.rim[i + 1].x, p.rim[i + 1].y); }
    ctx.strokeStyle = color; ctx.lineWidth = width || 2; ctx.lineCap = 'round';
    ctx.stroke();
  }

  function glow(x, y, r, color, alpha) {
    var g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, 'rgba(' + color + ',' + alpha + ')');
    g.addColorStop(1, 'rgba(' + color + ',0)');
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  function rr(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  var KITE_BAND = ['#c8453b', '#3565b8', '#3d8a62'];
  var NEON = ['#ff5fa2', '#4fe3e6', '#ffd25a', '#9d7bff'];
  var NEON_RGB = ['255,95,162', '79,227,230', '255,210,90', '157,123,255'];
  var SIGNS = ['노래방', '분식', '약', '당구', '찜질방', '철물', '국밥', '세탁', '만화', '이발'];
  var view = { x0: 0, x1: 0, y0: 0, y1: 0 };      // the part of the world on screen, set each frame

  function hash(a, b) { var v = Math.sin(a * 127.1 + b * 311.7) * 43758.5453; return v - Math.floor(v); }

  // The windows of a building face, those in view only. A few are lit.
  function windows(x0, y0, x1, y1, seed, fromRight) {
    var cw = 52, ch = 64, ww = 24, wh = 34;
    var c0 = Math.max(0, Math.floor((Math.max(y0, view.y0) - y0 - 22) / ch)), ix, iy, wx, wy, v;
    for (iy = c0; (wy = y0 + 22 + iy * ch) + wh <= y1 - 6 && wy < view.y1; iy++) {
      for (ix = 0; ix < 60; ix++) {
        wx = fromRight ? x1 - 14 - ww - ix * cw : x0 + 14 + ix * cw;
        if (wx < x0 + 6 || wx + ww > x1 - 6) break;
        if (wx + ww < view.x0 || wx > view.x1) { if (fromRight ? wx < view.x0 : wx > view.x1) break; continue; }
        v = hash(ix + seed, iy);
        ctx.fillStyle = v < 0.15 ? 'rgba(255,207,122,.85)' : v < 0.2 ? 'rgba(150,200,255,.7)' : 'rgba(120,138,205,.1)';
        ctx.fillRect(wx, wy, ww, wh);
        if (v < 0.2) { ctx.fillStyle = 'rgba(13,16,38,.55)'; ctx.fillRect(wx + ww / 2 - 1, wy, 2, wh); }
      }
    }
  }

  // The pegs along the top of a step: what the pestle catches on. Drawn
  // before the step itself, so each one stands out of its surface.
  var PEG_FILL = { cloud: '#f2f0fa', star: '#ffffff', ramp: '#7a5d14', ground: '#8c93b4', lamp: '#dfe4f2', kite: '#8c93b4', roof: '#9ad6d0' };
  function drawPegs(p) {
    var g = p.pegs, hw = C.PEG_W / 2, hh = C.PEG_H + 2;
    ctx.fillStyle = PEG_FILL[p.kind] || (p.sub === 'rung' || p.sub === 'pillar' ? '#e8a79c' : '#b9c0dc');
    ctx.beginPath();
    for (var k = 0; k < g.length; k++) {
      var q = g[k];
      if (q.x < view.x0 - 10 || q.x > view.x1 + 10) continue;
      var bx = q.x - q.nx * 2, by = q.y - q.ny * 2;         // start a little inside the surface
      ctx.moveTo(bx - q.tx * hw, by - q.ty * hw);
      ctx.lineTo(bx - q.tx * hw + q.nx * hh, by - q.ty * hw + q.ny * hh);
      ctx.lineTo(bx + q.tx * hw + q.nx * hh, by + q.ty * hw + q.ny * hh);
      ctx.lineTo(bx + q.tx * hw, by + q.ty * hw);
      ctx.closePath();
    }
    ctx.fill();
  }

  function drawPoly(p) {
    var x = p.rx, y = p.ry, w = p.rw, h = p.rh, i, ci;
    if (p.pegs) drawPegs(p);
    switch (p.kind) {
      case 'ground':
        // the street: asphalt, a kerb, and lane paint
        tracePoly(p); ctx.fillStyle = '#14162a'; ctx.fill();
        ctx.fillStyle = '#2a2d45'; ctx.fillRect(Math.max(p.minX, view.x0), 0, Math.min(p.maxX, view.x1) - Math.max(p.minX, view.x0), 9);
        ctx.fillStyle = 'rgba(255,210,90,.45)';
        for (i = Math.floor(view.x0 / 130) * 130; i < view.x1; i += 130) ctx.fillRect(i, 34, 62, 5);
        rim(p, 'rgba(150,160,215,.5)', 2);
        break;
      case 'cliff':
        // the buildings that close the street in on both sides
        tracePoly(p); ctx.fillStyle = '#0d1026'; ctx.fill();
        windows(p.minX, p.minY, p.maxX, p.maxY, p.id * 7, p.maxX < 0);
        if (p.sub === 'mesa') {
          ctx.fillStyle = '#272c52'; ctx.fillRect(p.minX, p.minY, p.maxX - p.minX, 14);   // the roof's parapet
          rim(p, 'rgba(170,188,245,.7)', 2.5);
        } else {
          rim(p, 'rgba(120,138,205,.45)', 2);
        }
        break;
      case 'rock':
        // poured concrete: kerbs, decks, balconies
        tracePoly(p); ctx.fillStyle = '#353a5e'; ctx.fill();
        ctx.save(); tracePoly(p); ctx.clip();
        ctx.fillStyle = 'rgba(12,14,36,.28)';
        for (i = Math.ceil(p.minX / 88) * 88; i < p.maxX; i += 88) ctx.fillRect(i, p.minY, 2, p.maxY - p.minY);   // formwork joints
        ctx.restore();
        rim(p, 'rgba(190,200,240,.75)', 2.5);
        break;
      case 'wall':
        // a brick wall, with something sprayed on it
        ctx.save();
        ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
        ctx.fillStyle = '#4a2c38'; ctx.fillRect(x, y, w, h);
        ctx.strokeStyle = 'rgba(22,12,26,.6)'; ctx.lineWidth = 2;
        ctx.beginPath();
        for (i = 0; i * 17 < h; i++) {
          ctx.moveTo(x, y + 18 + i * 17); ctx.lineTo(x + w, y + 18 + i * 17);
          for (var bx = x + (i % 2 ? 19 : 0); bx < x + w; bx += 38) { ctx.moveTo(bx, y + 18 + i * 17); ctx.lineTo(bx, y + 35 + i * 17); }
        }
        ctx.stroke();
        ctx.strokeStyle = 'rgba(255,95,162,.75)'; ctx.lineWidth = 4; ctx.lineCap = 'round';   // the tag: an eye, of course
        ctx.beginPath();
        ctx.moveTo(x + 60, y + 110); ctx.quadraticCurveTo(x + 105, y + 70, x + 150, y + 110);
        ctx.quadraticCurveTo(x + 105, y + 150, x + 60, y + 110); ctx.stroke();
        ctx.fillStyle = 'rgba(255,95,162,.75)'; ctx.beginPath(); ctx.arc(x + 105, y + 110, 11, 0, 6.2832); ctx.fill();
        ctx.fillStyle = '#1c1f3a'; ctx.fillRect(x, y, w, 18);            // coping
        ctx.fillStyle = 'rgba(190,200,240,.6)'; ctx.fillRect(x, y, w, 2.5);
        ctx.restore();
        break;
      case 'branch':
        // steel arms: a utility pole's crossarms, a signal pole's mast arms
        ctx.fillStyle = '#2b2f44';
        rr(x, y, w, h, 4); ctx.fill();
        ctx.fillStyle = 'rgba(12,14,36,.4)'; ctx.fillRect(x + 4, y + h - 7, w - 8, 3);
        if (p.tree === 'pine') {
          ctx.fillStyle = '#8c93b4';                                     // insulators under the crossarm
          ctx.fillRect(x + 14, y + h, 8, 10); ctx.fillRect(x + w - 22, y + h, 8, 10);
        }
        ctx.fillStyle = 'rgba(200,208,245,.6)'; ctx.fillRect(x + 6, y, w - 12, 2.5);
        break;
      case 'stone':
        drawStone(p);
        break;
      case 'roof':
        // the shop's roof: corrugated steel, painted teal a long time ago
        tracePoly(p); ctx.fillStyle = '#1d5356'; ctx.fill();
        ctx.save(); tracePoly(p); ctx.clip();
        ctx.strokeStyle = 'rgba(160,230,225,.2)'; ctx.lineWidth = 2;
        ctx.beginPath();
        for (i = 60; i < 670; i += 13) { ctx.moveTo(i, -1000); ctx.lineTo(i, -840); }   // the corrugation
        ctx.stroke();
        ctx.fillStyle = '#123638'; ctx.fillRect(40, -858, 640, 14);                       // shadowed eave line
        ctx.restore();
        rim(p, 'rgba(170,235,230,.55)', 2.5);
        ctx.fillStyle = '#2a2f55'; rr(326, -1000, 68, 14, 5); ctx.fill();                 // ridge cap
        ctx.fillStyle = 'rgba(190,200,240,.6)'; ctx.fillRect(332, -997, 56, 2.5);
        break;
      case 'kite':
        // a billboard. Whatever it advertises is looking at the rabbit.
        ctx.fillStyle = '#1c1f3a'; ctx.fillRect(x - 3, y, w + 6, h);
        ctx.fillStyle = '#ebe5d0'; ctx.fillRect(x + 3, y + 5, w - 6, h - 10);
        ctx.fillStyle = KITE_BAND[(p.hue || 0) % 3]; ctx.fillRect(x + 3, y + 5, w - 6, 18);
        var kx = x + w / 2, ky = y + h / 2 + 8, kdx = s.x - kx, kdy = s.y - ky, kd = Math.sqrt(kdx * kdx + kdy * kdy) || 1;
        var lid = reduceMotion ? 1 : Math.min(1, Math.abs(Math.sin(nowT * 0.43 + x * 0.013)) * 9);
        var er = Math.min(18, h * 0.24);
        ctx.fillStyle = '#f6f1ea'; ctx.beginPath(); ctx.ellipse(kx, ky, er * 1.9, er * Math.max(0.08, lid), 0, 0, 6.2832); ctx.fill();
        if (lid > 0.5) {
          ctx.fillStyle = '#3565b8'; ctx.beginPath(); ctx.arc(kx + (kdx / kd) * er * 0.7, ky + (kdy / kd) * er * 0.3, er * 0.62, 0, 6.2832); ctx.fill();
          ctx.fillStyle = '#0b0b12'; ctx.beginPath(); ctx.arc(kx + (kdx / kd) * er * 0.8, ky + (kdy / kd) * er * 0.35, er * 0.3, 0, 6.2832); ctx.fill();
        }
        ctx.strokeStyle = '#2a1a22'; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.ellipse(kx, ky, er * 1.9, er * Math.max(0.08, lid), 0, 0, 6.2832); ctx.stroke();
        ctx.fillStyle = 'rgba(255,240,200,.9)';                                           // the lamps along the top
        for (i = 0; i < 3; i++) ctx.fillRect(x + w * (0.2 + i * 0.3) - 5, y, 10, 3);
        break;
      case 'lamp':
        // a lit shop sign
        ci = p.id % NEON.length;
        var fl = reduceMotion || hash(Math.floor(nowT * 9), p.id) > 0.035 ? 1 : 0.35;     // now and then it flickers
        ctx.save(); ctx.globalCompositeOperation = 'lighter';
        glow(x + w / 2, y + h / 2, w * 0.95, NEON_RGB[ci], 0.2 * fl);
        ctx.restore();
        ctx.fillStyle = '#12142a'; rr(x, y, w, h, 7); ctx.fill();
        ctx.globalAlpha = fl;
        ctx.strokeStyle = NEON[ci]; ctx.lineWidth = 3; rr(x + 6, y + 7, w - 12, h - 14, 5); ctx.stroke();
        var word = SIGNS[p.id % SIGNS.length], fs = Math.min(h * 0.46, (w - 26) / word.length);
        ctx.fillStyle = NEON[ci]; ctx.font = '700 ' + fs.toFixed(1) + 'px "Gowun Dodum", sans-serif';
        ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
        ctx.fillText(word, x + w / 2, y + h / 2 + 2);
        ctx.globalAlpha = 1;
        ctx.fillStyle = 'rgba(230,236,255,.75)'; ctx.fillRect(x + 6, y, w - 12, 2.5);
        break;
      case 'bird':
        // a drone holding still. The camera under it is not holding still.
        var f = p.face || 1, cx = x + w / 2;
        ctx.fillStyle = 'rgba(200,210,245,.22)';
        ctx.beginPath(); ctx.ellipse(x + 15, y + 3, 22, 3.5, 0, 0, 6.2832); ctx.ellipse(x + w - 15, y + 3, 22, 3.5, 0, 0, 6.2832); ctx.fill();
        ctx.fillStyle = '#23263a';
        rr(x, y, w, 9, 3); ctx.fill();
        rr(cx - 20, y + 5, 40, h - 2, 7); ctx.fill();
        ctx.fillStyle = '#0b0b12'; ctx.beginPath(); ctx.arc(cx + f * 6, y + h + 3, 6.5, 0, 6.2832); ctx.fill();
        var bw = watch(cx + f * 6, y + h + 3, 3);
        ctx.fillStyle = '#ff5f57'; ctx.beginPath(); ctx.arc(bw[0], bw[1], 2.2, 0, 6.2832); ctx.fill();
        ctx.fillStyle = reduceMotion || Math.sin(nowT * 5 + p.id) > 0 ? '#5df59a' : '#1d5a3a';
        ctx.beginPath(); ctx.arc(cx - f * 13, y + 13, 1.8, 0, 6.2832); ctx.fill();
        ctx.fillStyle = 'rgba(200,208,245,.7)'; ctx.fillRect(x + 5, y, w - 10, 2.5);
        break;
      case 'cloud':
        // exhaust and steam, lit from below by the street
        ctx.fillStyle = 'rgba(160,150,185,.26)';
        ctx.beginPath();
        ctx.ellipse(x + w * 0.3, y + h + 4, w * 0.26, 17, 0, 0, 6.2832);
        ctx.ellipse(x + w * 0.68, y + h + 8, w * 0.3, 20, 0, 0, 6.2832);
        ctx.fill();
        var cg = ctx.createLinearGradient(0, y, 0, y + h);
        cg.addColorStop(0, '#dcdcec'); cg.addColorStop(1, '#8a82a8');
        tracePoly(p); ctx.fillStyle = cg; ctx.fill();
        break;
      case 'ramp':
        // a crane's boom, lying on the slant
        tracePoly(p); ctx.fillStyle = '#c49a2c'; ctx.fill();
        ctx.save(); tracePoly(p); ctx.clip();
        ctx.strokeStyle = 'rgba(40,30,10,.55)'; ctx.lineWidth = 3;
        ctx.beginPath();
        for (i = Math.ceil(p.minX / 40) * 40 - 80; i < p.maxX + 80; i += 40) {
          ctx.moveTo(i, p.maxY); ctx.lineTo(i + 20, p.minY - 10); ctx.lineTo(i + 40, p.maxY);
          ctx.moveTo(i, p.minY); ctx.lineTo(i + 20, p.maxY + 10); ctx.lineTo(i + 40, p.minY);
        }
        ctx.stroke();
        ctx.restore();
        ctx.lineJoin = 'round'; ctx.strokeStyle = '#7a5d14'; ctx.lineWidth = 3; tracePoly(p); ctx.stroke();
        rim(p, 'rgba(255,238,170,.9)', 2.5);
        break;
      case 'star':
        // a neon tube, hanging from nothing
        ci = p.id % NEON.length;
        ctx.save(); ctx.globalCompositeOperation = 'lighter';
        glow(x + w / 2, y + h / 2, w * 0.62, NEON_RGB[ci], 0.16);
        ctx.restore();
        ctx.strokeStyle = 'rgba(200,208,245,.25)'; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(x + 12, y); ctx.lineTo(x + 12, y - 46); ctx.moveTo(x + w - 12, y); ctx.lineTo(x + w - 12, y - 46); ctx.stroke();
        ctx.fillStyle = NEON[ci]; rr(x, y, w, h, 6); ctx.fill();
        ctx.fillStyle = 'rgba(255,255,255,.7)'; rr(x + 10, y + 3.5, w - 20, h - 7, 3); ctx.fill();
        ctx.fillStyle = '#2b2f44'; ctx.fillRect(x, y, 9, h); ctx.fillRect(x + w - 9, y, 9, h);
        break;
      case 'moon':
        if (p.sub === 'end') drawBasket(p, Sim.END); else drawDish(p, Sim.MOON);
        break;
    }
  }

  // 108 m: a satellite dish, pointed straight up, big enough to sit in.
  function drawDish(p, M) {
    var by = -(M.cy - M.R), f = Sim.UPPER.plats[0];
    var mg = ctx.createLinearGradient(0, by, 0, by + 170);
    mg.addColorStop(0, '#5a6088'); mg.addColorStop(1, 'rgba(90,96,136,0)');
    ctx.fillStyle = mg; ctx.fillRect(M.cx - 11, by - 4, 22, 174);                          // the mast it stands on
    ctx.strokeStyle = 'rgba(200,208,245,.45)'; ctx.lineWidth = 2;                          // struts up to the feed
    ctx.beginPath();
    ctx.moveTo(M.cx - 176, -(M.cy - 66)); ctx.lineTo(f.x + 4, -(f.top - f.t));
    ctx.moveTo(M.cx + 176, -(M.cy - 66)); ctx.lineTo(f.x + f.w - 4, -(f.top - f.t));
    ctx.stroke();
    var dg = ctx.createLinearGradient(0, -(M.cy - 60), 0, -(M.cy - 195));
    dg.addColorStop(0, '#eef1fb'); dg.addColorStop(1, '#8a92b6');
    tracePoly(p); ctx.fillStyle = dg; ctx.fill();
    ctx.strokeStyle = 'rgba(60,66,110,.35)'; ctx.lineWidth = 1.5;                          // panel seams
    ctx.beginPath();
    for (var a = -2; a <= 2; a++) { ctx.moveTo(M.cx + a * 62, -(M.cy - 188)); ctx.lineTo(M.cx + a * 74, -(M.cy - 110 - Math.abs(a) * 12)); }
    ctx.stroke();
    ctx.fillStyle = reduceMotion || Math.sin(nowT * 3) > 0 ? '#ff5f57' : '#5a1f24';        // aircraft warning lights
    ctx.beginPath(); ctx.arc(M.cx - 177, -(M.cy - 62), 4, 0, 6.2832); ctx.arc(M.cx + 177, -(M.cy - 62), 4, 0, 6.2832); ctx.fill();
  }

  // 1972 m: the basket of a hot-air balloon, and the balloon over it.
  function drawBasket(p, M) {
    var cx = M.cx, ey = -(M.cy + 470);
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    glow(cx, -(M.cy + 60), 520, '255,190,110', 0.22);
    ctx.restore();
    ctx.strokeStyle = 'rgba(243,238,221,.55)'; ctx.lineWidth = 2;                          // ropes
    ctx.beginPath();
    for (var k = -1; k <= 1; k += 2) {
      ctx.moveTo(cx + k * 176, -(M.cy - 66)); ctx.lineTo(cx + k * 150, ey + 300);
      ctx.moveTo(cx + k * 120, -(M.cy - 150)); ctx.lineTo(cx + k * 70, ey + 345);
    }
    ctx.stroke();
    ctx.save();                                                                            // the envelope, in stripes
    ctx.beginPath(); ctx.ellipse(cx, ey, 330, 360, 0, 0, 6.2832); ctx.clip();
    var cols = ['#e2574c', '#f3eedd', '#ffd25a', '#f3eedd'];
    for (k = 0; k < 8; k++) { ctx.fillStyle = cols[k % 4]; ctx.fillRect(cx - 330 + k * 82.5, ey - 360, 83, 720); }
    var sh = ctx.createRadialGradient(cx - 110, ey - 140, 40, cx, ey, 380);
    sh.addColorStop(0, 'rgba(255,255,255,.16)'); sh.addColorStop(1, 'rgba(10,8,30,.5)');
    ctx.fillStyle = sh; ctx.fillRect(cx - 330, ey - 360, 660, 720);
    ctx.restore();
    ctx.fillStyle = '#3a2c30'; ctx.fillRect(cx - 74, ey + 340, 148, 14);                   // the mouth of the balloon
    if (!reduceMotion) {
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      glow(cx, ey + 372, 46 + Math.sin(nowT * 11) * 6, '255,170,70', 0.5);
      ctx.restore();
    }
    var wg = ctx.createLinearGradient(0, -(M.cy - 60), 0, -(M.cy - 195));
    wg.addColorStop(0, '#c99a5e'); wg.addColorStop(1, '#7a5632');
    tracePoly(p); ctx.fillStyle = wg; ctx.fill();
    ctx.save(); tracePoly(p); ctx.clip();                                                  // wicker
    ctx.strokeStyle = 'rgba(60,36,16,.4)'; ctx.lineWidth = 2;
    ctx.beginPath();
    for (k = -12; k <= 12; k++) {
      ctx.moveTo(cx + k * 18, -(M.cy - 200)); ctx.lineTo(cx + k * 18 + 60, -(M.cy - 50));
      ctx.moveTo(cx + k * 18, -(M.cy - 200)); ctx.lineTo(cx + k * 18 - 60, -(M.cy - 50));
    }
    ctx.stroke();
    ctx.restore();
  }

  // The pigeon. Plump, calm, and looking straight at you with both eyes.
  function drawPigeon(p) {
    var f = p.phase === 'warn' ? p.dir : (p.vx >= 0 ? 1 : -1);
    var flap = Math.sin(nowT * 24) * 0.85, bob = Math.sin(nowT * 9) * 1.5, e;
    ctx.save();
    ctx.translate(p.x, p.y);
    if (p.phase === 'shooed') ctx.rotate(p.t * 11 * f);
    ctx.fillStyle = '#5b5f80';                                                            // tail
    ctx.beginPath(); ctx.moveTo(-f * 10, 0); ctx.lineTo(-f * 30, -4); ctx.lineTo(-f * 30, 8); ctx.lineTo(-f * 10, 9); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#6d7193';                                                            // far wing
    ctx.save(); ctx.translate(-f * 2, -6); ctx.rotate(-f * (0.5 + flap));
    ctx.beginPath(); ctx.ellipse(-f * 4, -13, 8, 17, 0, 0, 6.2832); ctx.fill(); ctx.restore();
    ctx.fillStyle = '#a3a6c2'; ctx.beginPath(); ctx.ellipse(0, 3, 18, 13, 0, 0, 6.2832); ctx.fill();        // body
    ctx.fillStyle = '#5f9a84'; ctx.beginPath(); ctx.ellipse(f * 10, -3, 8, 9, 0, 0, 6.2832); ctx.fill();    // green and violet neck
    ctx.fillStyle = '#8f66b0'; ctx.beginPath(); ctx.ellipse(f * 12, 1, 6, 5, 0, 0, 6.2832); ctx.fill();
    ctx.fillStyle = '#8d91b0'; ctx.beginPath(); ctx.arc(f * 14, -12 + bob, 8.5, 0, 6.2832); ctx.fill();     // head
    ctx.fillStyle = '#e8c98a';                                                            // beak
    ctx.beginPath(); ctx.moveTo(f * 21, -13 + bob); ctx.lineTo(f * 29, -10 + bob); ctx.lineTo(f * 21, -8 + bob); ctx.closePath(); ctx.fill();
    for (e = -1; e <= 1; e += 2) {                                                        // both eyes, wide open
      ctx.fillStyle = '#f08a3c'; ctx.beginPath(); ctx.arc(f * 14 + e * 4, -13 + bob, 3.6, 0, 6.2832); ctx.fill();
      ctx.fillStyle = '#0a0e2a'; ctx.beginPath(); ctx.arc(f * 14 + e * 4, -13 + bob, 1.3, 0, 6.2832); ctx.fill();
    }
    ctx.fillStyle = '#7d81a3';                                                            // near wing
    ctx.save(); ctx.translate(-f * 3, -3); ctx.rotate(-f * (0.2 + flap * 0.9));
    ctx.beginPath(); ctx.ellipse(-f * 5, -13, 9, 18, 0, 0, 6.2832); ctx.fill(); ctx.restore();
    ctx.strokeStyle = '#d9788c'; ctx.lineWidth = 1.6; ctx.lineCap = 'round';              // little pink feet
    ctx.beginPath(); ctx.moveTo(-3, 14); ctx.lineTo(-4, 20); ctx.moveTo(4, 14); ctx.lineTo(4, 20); ctx.stroke();
    ctx.restore();
    if (p.phase === 'warn') {
      ctx.font = '17px "Gowun Dodum", sans-serif'; ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(243,238,221,' + (0.55 + 0.4 * Math.sin(nowT * 8)).toFixed(2) + ')';
      ctx.fillText('구구', p.x, p.y - 30);
    }
  }

  function drawStone(p) {
    var x = p.rx, y = p.ry, w = p.rw, h = p.rh, k;
    var g = ctx.createLinearGradient(0, y, 0, y + h);
    g.addColorStop(0, '#7f86aa'); g.addColorStop(1, '#565d86');
    ctx.fillStyle = g;
    if (p.sub === 'pslab') {
      // a deck of the transmitter tower: steel plate, braced underneath
      ctx.fillStyle = '#3d4263';
      ctx.beginPath();
      ctx.moveTo(x, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + 8); ctx.lineTo(x + w - 26, y + h); ctx.lineTo(x + 26, y + h); ctx.lineTo(x, y + 8);
      ctx.closePath(); ctx.fill();
      ctx.fillStyle = 'rgba(61,66,99,.5)'; ctx.fillRect(x, y + 8, w, h - 8);               // the block is square: fill the corners faintly
      ctx.fillStyle = '#ffd25a';                                                          // hazard stripe along the edge
      for (k = 0; k * 22 < w - 8; k += 2) ctx.fillRect(x + 4 + k * 22, y + 3, Math.min(22, w - 8 - k * 22), 4);
    } else if (p.sub === 'pbody') {
      // a section of lattice mast
      ctx.fillStyle = '#1c1f3a'; ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = '#6a7098'; ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(x + 2, y); ctx.lineTo(x + w - 2, y + h); ctx.moveTo(x + w - 2, y); ctx.lineTo(x + 2, y + h);
      ctx.moveTo(x + 2, y); ctx.lineTo(x + 2, y + h); ctx.moveTo(x + w - 2, y); ctx.lineTo(x + w - 2, y + h);
      ctx.stroke();
    } else if (p.sub === 'lantern') {
      // a vending machine, lit, humming
      ctx.fillStyle = '#b8324a'; rr(x, y, w, h, 5); ctx.fill();
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      glow(x + w / 2, y + 46, 100, '170,220,255', 0.22);
      ctx.restore();
      ctx.fillStyle = '#dff1ff'; ctx.fillRect(x + 8, y + 10, w - 16, 62);
      var cans = ['#e2574c', '#ffd25a', '#4fe3e6', '#5df59a', '#ff5fa2'];
      for (k = 0; k < 15; k++) { ctx.fillStyle = cans[(k * 3 + (k / 5 | 0)) % 5]; ctx.fillRect(x + 12 + (k % 5) * 12, y + 14 + (k / 5 | 0) * 19, 8, 14); }
      ctx.fillStyle = '#1c1f3a'; ctx.fillRect(x + 12, y + 84, w - 24, 20);                // where the drink falls
      ctx.fillStyle = '#ffd25a'; ctx.fillRect(x + w - 16, y + 76, 6, 4);
    } else if (p.sub === 'spire') {
      // the antenna, with its warning light
      ctx.fillStyle = '#c8453b'; ctx.fillRect(x + 4, y, w - 8, h);
      ctx.fillStyle = '#ebe5d0';
      for (k = 0; k < 3; k++) ctx.fillRect(x + 4, y + 14 + k * 26, w - 8, 12);
      ctx.fillStyle = '#6a7098';
      for (k = 0; k < 2; k++) ctx.fillRect(x - 6, y + 30 + k * 26, w + 12, 3);
      var on = reduceMotion || Math.sin(nowT * 2.4) > 0;
      if (on) { ctx.save(); ctx.globalCompositeOperation = 'lighter'; glow(x + w / 2, y - 3, 34, '255,80,70', 0.5); ctx.restore(); }
      ctx.fillStyle = on ? '#ff5f57' : '#5a1f24'; ctx.beginPath(); ctx.arc(x + w / 2, y - 3, 4.5, 0, 6.2832); ctx.fill();
      return;
    } else if (p.sub === 'altar') {
      // a rooftop water tank
      ctx.fillStyle = '#2f6fb0'; rr(x, y, w, h, 8); ctx.fill();
      ctx.fillStyle = 'rgba(10,20,60,.3)';
      for (k = 1; k < 4; k++) ctx.fillRect(x, y + k * (h / 4) - 1.5, w, 3);
      ctx.fillStyle = 'rgba(255,255,255,.18)'; ctx.fillRect(x + 8, y + 4, 8, h - 8);
    } else if (p.sub === 'pillar') {
      // a steel column of a building going up; only the part in view is drawn
      var vy0 = Math.max(y, view.y0), vy1 = Math.min(y + h, view.y1);
      ctx.fillStyle = '#a8443a'; ctx.fillRect(x, vy0, w, vy1 - vy0);
      ctx.fillStyle = '#7c2f2a'; ctx.fillRect(x + 9, vy0, w - 18, vy1 - vy0);              // the web between the flanges
      ctx.fillStyle = 'rgba(40,12,12,.5)';
      for (var py = y + Math.ceil((vy0 - y) / 91) * 91; py < vy1; py += 91) ctx.fillRect(x, py, w, 4);
      ctx.fillStyle = 'rgba(255,200,180,.25)'; ctx.fillRect(x, vy0, 2.5, vy1 - vy0);
      if (vy0 === y) { ctx.fillStyle = 'rgba(255,220,200,.7)'; ctx.fillRect(x, y, w, 2.5); }
      return;
    } else if (p.sub === 'rung') {
      // a steel beam bolted to the column
      ctx.fillStyle = '#a8443a'; ctx.fillRect(x, y, w, h);
      ctx.fillStyle = '#7c2f2a'; ctx.fillRect(x, y + 6, w, h - 12);
      ctx.fillStyle = 'rgba(40,12,12,.6)';
      for (k = 0; k * 28 < w - 10; k++) { ctx.beginPath(); ctx.arc(x + 10 + k * 28, y + h / 2, 2, 0, 6.2832); ctx.fill(); }
      ctx.fillStyle = 'rgba(255,220,200,.75)'; ctx.fillRect(x, y, w, 2.5);
      return;
    } else if (p.sub === 'meteor') {
      // an air conditioner's outdoor unit, still running
      ctx.fillStyle = '#c9cede'; rr(x, y, w, h, 5); ctx.fill();
      ctx.fillStyle = '#9aa0b8'; ctx.fillRect(x, y + h - 7, w, 7);
      var fans = w > 150 ? 2 : 1, fr = h / 2 - 7;
      for (k = 0; k < fans; k++) {
        var fx = x + (fans === 2 ? w * (0.27 + k * 0.42) : w * 0.36), fy = y + h / 2 - 2;
        ctx.fillStyle = '#23263a'; ctx.beginPath(); ctx.arc(fx, fy, fr, 0, 6.2832); ctx.fill();
        ctx.strokeStyle = 'rgba(201,206,222,.7)'; ctx.lineWidth = 2;
        var spin = reduceMotion ? 0.4 : nowT * 9 + p.id;
        ctx.beginPath();
        for (var b = 0; b < 3; b++) { ctx.moveTo(fx, fy); ctx.lineTo(fx + Math.cos(spin + b * 2.094) * (fr - 2), fy + Math.sin(spin + b * 2.094) * (fr - 2)); }
        ctx.stroke();
        ctx.beginPath(); ctx.arc(fx, fy, fr, 0, 6.2832); ctx.stroke();
      }
      ctx.fillStyle = 'rgba(40,44,70,.35)';
      for (k = 0; k < 4; k++) ctx.fillRect(x + w - 34, y + 9 + k * 7, 24, 3);              // vent slots
      ctx.fillStyle = 'rgba(255,255,255,.8)'; ctx.fillRect(x + 5, y, w - 10, 2.5);
      return;
    } else {
      ctx.fillRect(x, y, w, h);                                                           // plain concrete: the shop's step, the tower's footing
    }
    ctx.fillStyle = 'rgba(214,222,250,.75)'; ctx.fillRect(x, y, w, 2.5);
  }

  // Scenery that the rabbit cannot touch: drawn dimmer than anything solid.
  function watch(x, y, r) {            // where a pupil at (x, y) sits when it looks at the rabbit
    var dx = s.x - x, dy = s.y - y, d = Math.sqrt(dx * dx + dy * dy) || 1;
    return [x + (dx / d) * r, y + (dy / d) * r];
  }

  function drawBackdrop() {
    var i, w;
    // Down the street to the far left: traffic cones, and a manhole whose
    // cover keeps lifting.
    var cones = [-430, -362, -286, -150];
    for (i = 0; i < cones.length; i++) {
      var qx = cones[i], qh = 40 + (i % 2) * 8;
      ctx.fillStyle = '#d86a2c';
      ctx.beginPath(); ctx.moveTo(qx - 13, 0); ctx.lineTo(qx - 4, -qh); ctx.lineTo(qx + 4, -qh); ctx.lineTo(qx + 13, 0); ctx.closePath(); ctx.fill();
      ctx.fillStyle = '#ebe5d0'; ctx.fillRect(qx - 8.5, -qh * 0.55, 17, 6);
      ctx.fillStyle = '#8a3f18'; ctx.fillRect(qx - 17, -4, 34, 4);
    }
    var lift = reduceMotion ? 6 : 5 + Math.sin(nowT * 1.1) * 4;
    ctx.fillStyle = '#05060f'; ctx.fillRect(-248, -lift, 52, lift);
    ctx.fillStyle = '#f6e3a1';
    w = watch(-229, -lift / 2, 1.5); ctx.beginPath(); ctx.arc(w[0], w[1], 1.8, 0, 6.2832); ctx.fill();
    w = watch(-215, -lift / 2, 1.5); ctx.beginPath(); ctx.arc(w[0], w[1], 1.8, 0, 6.2832); ctx.fill();
    ctx.fillStyle = '#3a3f58'; ctx.beginPath(); ctx.ellipse(-222, -lift, 30, 5, 0, 0, 6.2832); ctx.fill();

    // CCTV on the big roof: two cameras, both on the rabbit
    for (i = 0; i < 2; i++) {
      var gx = 1770 + i * 62, gy = -Sim.MESA.top, gh = 150 - i * 22;
      ctx.fillStyle = '#2b2f44'; ctx.fillRect(gx - 3, gy - gh, 6, gh);
      var ang = Math.atan2(s.y - (gy - gh), s.x - gx);
      ctx.save(); ctx.translate(gx, gy - gh); ctx.rotate(ang);
      ctx.fillStyle = '#dfe4f2'; rr(-8, -8, 34, 16, 4); ctx.fill();
      ctx.fillStyle = '#0b0b12'; ctx.beginPath(); ctx.arc(26, 0, 6, 0, 6.2832); ctx.fill();
      ctx.fillStyle = '#ff5f57'; ctx.beginPath(); ctx.arc(26, 0, 2.2, 0, 6.2832); ctx.fill();
      ctx.restore();
    }

    // the utility pole whose crossarms are the first steps up
    ctx.fillStyle = '#262a3e'; ctx.fillRect(1010, -650, 18, 650);
    ctx.fillStyle = '#3d4263'; rr(1030, -330, 34, 52, 4); ctx.fill();                      // transformer
    ctx.strokeStyle = 'rgba(12,14,30,.9)'; ctx.lineWidth = 1.5;                             // wires off to the building
    ctx.beginPath();
    ctx.moveTo(1019, -640); ctx.quadraticCurveTo(1110, -585, 1200, -628);
    ctx.moveTo(1019, -622); ctx.quadraticCurveTo(1110, -560, 1200, -604);
    ctx.stroke();

    // the corner shop under the steel roof
    ctx.fillStyle = '#2b2a40'; ctx.fillRect(170, -846, 380, 146);
    ctx.save(); ctx.globalCompositeOperation = 'lighter';
    glow(360, -770, 230, '200,225,255', 0.14);
    ctx.restore();
    ctx.fillStyle = '#dfeeff'; ctx.fillRect(196, -812, 226, 112);                          // the lit shop window
    var goods = ['#e2574c', '#ffd25a', '#4fe3e6', '#5df59a', '#ff5fa2', '#f3eedd'];
    for (i = 0; i < 36; i++) { ctx.fillStyle = goods[(i * 5 + (i / 12 | 0) * 2) % 6]; ctx.fillRect(204 + (i % 12) * 18, -800 + (i / 12 | 0) * 34, 12, 20); }
    ctx.fillStyle = 'rgba(43,42,64,.85)';
    for (i = 0; i < 3; i++) ctx.fillRect(196, -778 + i * 34, 226, 4);                      // shelves
    ctx.fillStyle = '#9fd0ff'; ctx.fillRect(446, -812, 76, 112);                           // the door
    ctx.fillStyle = '#2b2a40'; ctx.fillRect(482, -812, 4, 112);
    ctx.fillStyle = '#c8453b'; ctx.fillRect(164, -846, 392, 26);                           // the sign over it
    ctx.fillStyle = '#f3eedd'; ctx.font = '700 19px "Gowun Dodum", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('24시 슈퍼', 360, -832);

    // the signal pole whose mast arms are the way up from the roof
    ctx.fillStyle = '#262a3e'; ctx.fillRect(34, -1300, 16, 1300);
    ctx.fillStyle = '#3d4263'; ctx.fillRect(26, -40, 32, 40);
  }

  // Signal heads hanging under the mast arms. They change for no traffic.
  function drawSignals() {
    var heads = [[120, -1056], [380, -1156]], cyc = reduceMotion ? 0 : (nowT % 9);
    var on = cyc < 4 ? 0 : cyc < 5 ? 1 : 2, cols = ['#ff5f57', '#ffd25a', '#5df59a'], dim = ['#4a1c20', '#4a3d18', '#1a4a2c'];
    for (var i = 0; i < heads.length; i++) {
      var hx = heads[i][0], hy = heads[i][1], lit = (on + i) % 3;
      ctx.fillStyle = '#1a1c2c'; rr(hx - 11, hy, 22, 58, 5); ctx.fill();
      for (var k = 0; k < 3; k++) {
        if (k === lit) { ctx.save(); ctx.globalCompositeOperation = 'lighter'; glow(hx, hy + 11 + k * 18, 26, k === 0 ? '255,95,87' : k === 1 ? '255,210,90' : '93,245,154', 0.45); ctx.restore(); }
        ctx.fillStyle = k === lit ? cols[k] : dim[k];
        ctx.beginPath(); ctx.arc(hx, hy + 11 + k * 18, 6.5, 0, 6.2832); ctx.fill();
      }
    }
  }

  // Draws the rabbit and its pestle on any 2D context, so the dressing-up
  // preview shows exactly what the game will.
  function drawRabbitOn(g, x, y, tipX, tipY, earA, dir, sq, rot) {
    var R = C.BODY_R, e;
    var fur = lookItem('fur', skin.fur), wood = lookItem('pestle', skin.pestle);
    var tx = tipX - x, ty = tipY - y, tl = Math.sqrt(tx * tx + ty * ty) || 1, ux = tx / tl, uy = ty / tl;

    // pestle: slim shaft, heavy rounded head at the working end
    g.lineCap = 'round';
    g.strokeStyle = wood.b; g.lineWidth = 7;
    g.beginPath(); g.moveTo(x - ux * 14, y - uy * 14); g.lineTo(tipX - ux * 6, tipY - uy * 6); g.stroke();
    g.strokeStyle = wood.a; g.lineWidth = C.TIP_R * 2;
    g.beginPath(); g.moveTo(tipX - ux * 18, tipY - uy * 18); g.lineTo(tipX, tipY); g.stroke();
    g.strokeStyle = 'rgba(255,255,255,.4)'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(tipX - ux * 16 + uy * 4, tipY - uy * 16 - ux * 4); g.lineTo(tipX - ux * 3 + uy * 4, tipY - uy * 3 - ux * 4); g.stroke();

    g.save();
    g.translate(x, y + R);
    g.scale(1 + sq * 0.6, 1 - sq);
    g.translate(0, -R);
    if (rot) g.rotate(rot);
    if (!reduceMotion) { var br = 1 + Math.sin(nowT * 1.7) * 0.013; g.scale(br, 1 / br); }   // it breathes

    // ears lean against the motion
    for (e = -1; e <= 1; e += 2) {
      g.save();
      if (skin.ears === 'lop') { g.translate(e * 15, -R + 13); g.rotate(e * 2.25 + earA * 0.6); }
      else { g.translate(e * 8, -R + 5); g.rotate(e * 0.2 + earA); }
      var len = skin.ears === 'short' ? 11 : skin.ears === 'lop' ? 16 : 19;
      g.fillStyle = fur.a; g.beginPath(); g.ellipse(0, -len + 2, 6.5, len, 0, 0, 6.2832); g.fill();
      g.fillStyle = fur.inner; g.beginPath(); g.ellipse(0, -len + 3, 2.8, len * 0.62, 0, 0, 6.2832); g.fill();
      g.restore();
    }
    // tail, body
    g.fillStyle = fur.a; g.beginPath(); g.arc(-dir * (R - 2), 9, 6.5, 0, 6.2832); g.fill();
    var bg = g.createRadialGradient(-6, -8, 4, 0, 0, R);
    bg.addColorStop(0, fur.a); bg.addColorStop(1, fur.b);
    g.fillStyle = bg; g.beginPath(); g.arc(0, 0, R, 0, 6.2832); g.fill();

    if (photoImg) {
      // the uploaded picture, cut to the round body
      var pw = photoImg.naturalWidth || photoImg.width, ph = photoImg.naturalHeight || photoImg.height, pm = Math.min(pw, ph) || 1;
      var dw = 2 * R * photo.zoom * (pw / pm), dh = 2 * R * photo.zoom * (ph / pm);
      g.save();
      g.beginPath(); g.arc(0, 0, R, 0, 6.2832); g.clip();
      g.drawImage(photoImg, -dw / 2 + photo.ox * R, -dh / 2 + photo.oy * R, dw, dh);
      g.restore();
      g.strokeStyle = fur.b; g.lineWidth = 1.5;
      g.beginPath(); g.arc(0, 0, R - 0.75, 0, 6.2832); g.stroke();
    }

    if (skin.extra === 'scarf') {
      g.save();
      g.beginPath(); g.arc(0, 0, R, 0, 6.2832); g.clip();
      g.fillStyle = '#c8453b'; g.fillRect(-R, 7, R * 2, 8);
      g.restore();
      g.save();
      g.translate(-dir * 13, 12); g.rotate(-dir * (0.5 - earA * dir * 0.8));
      g.fillStyle = '#c8453b'; g.fillRect(-3.5, 0, 7, 17);
      g.fillStyle = '#f3eedd'; g.fillRect(-3.5, 13, 7, 2);
      g.restore();
    }

    // The face. It turns toward the pestle a little, but it is the face of a
    // person: skin, lidded eyes with wet highlights, a nose, lips, teeth.
    var fx = dir * 4;
    if (!photoImg || photo.face) drawFace(g, fx, ux, uy, fur);

    if (skin.extra === 'glasses') {
      g.strokeStyle = fur.eye; g.lineWidth = 1.6;
      g.beginPath(); g.arc(fx - 7, -5, 5.6, 0, 6.2832); g.stroke();
      g.beginPath(); g.arc(fx + 7, -5, 5.6, 0, 6.2832); g.stroke();
      g.beginPath(); g.moveTo(fx - 1.4, -5); g.lineTo(fx + 1.4, -5); g.stroke();
    } else if (skin.extra === 'ribbon') {
      g.save();
      g.translate(dir * 11, -R + 5);
      g.fillStyle = '#e85a7a';
      g.beginPath(); g.moveTo(0, 0); g.lineTo(-9, -6); g.lineTo(-9, 6); g.closePath(); g.fill();
      g.beginPath(); g.moveTo(0, 0); g.lineTo(9, -6); g.lineTo(9, 6); g.closePath(); g.fill();
      g.fillStyle = '#ffd0da'; g.beginPath(); g.arc(0, 0, 2.6, 0, 6.2832); g.fill();
      g.restore();
    } else if (skin.extra === 'gat') {
      // 갓: a wide sheer brim and a small crown, worn between the ears
      g.fillStyle = 'rgba(16,16,34,.9)';
      g.beginPath(); g.moveTo(-9, -R + 2); g.lineTo(-7, -R - 13); g.lineTo(7, -R - 13); g.lineTo(9, -R + 2); g.closePath(); g.fill();
      g.fillStyle = 'rgba(16,16,34,.78)';
      g.beginPath(); g.ellipse(0, -R + 3, 27, 5, 0, 0, 6.2832); g.fill();
      g.strokeStyle = 'rgba(246,227,161,.6)'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(-8.5, -R - 1); g.lineTo(8.5, -R - 1); g.stroke();
    }
    g.restore();

    // hands on the shaft: not paws. Four fingers each, wrapped round the wood.
    for (e = 0; e < 2; e++) {
      var hx = x + ux * (20 + e * 11), hy = y + uy * (20 + e * 11);
      g.fillStyle = '#e2b39f'; g.beginPath(); g.arc(hx, hy, 5.2, 0, 6.2832); g.fill();
      g.strokeStyle = '#eec3b0'; g.lineWidth = 2.1; g.lineCap = 'round';
      g.beginPath();
      for (var fi = -1.5; fi <= 1.5; fi += 1) {
        g.moveTo(hx + ux * fi * 2.3 - uy * 4.2, hy + uy * fi * 2.3 + ux * 4.2);
        g.lineTo(hx + ux * fi * 2.3 + uy * 4.2, hy + uy * fi * 2.3 - ux * 4.2);
      }
      g.stroke();
      g.strokeStyle = 'rgba(120,70,70,.5)'; g.lineWidth = 0.7;                             // knuckle creases
      g.beginPath();
      for (fi = -1; fi <= 1; fi += 1) {
        g.moveTo(hx + ux * fi * 2.3 - uy * 2, hy + uy * fi * 2.3 + ux * 2);
        g.lineTo(hx + ux * fi * 2.3 + uy * 2, hy + uy * fi * 2.3 - ux * 2);
      }
      g.stroke();
    }
  }

  function drawFace(g, fx, ux, uy, fur) {
    var kind = skin.face, e;
    var still = reduceMotion ? 0 : 1;
    // a patch of skin where the fur should be, blended at the edge
    var sk = g.createRadialGradient(fx - 2, 0, 3, fx, 2, 15.5);
    sk.addColorStop(0, '#f3d0bd'); sk.addColorStop(0.72, '#e0ad98'); sk.addColorStop(1, 'rgba(214,160,140,0)');
    g.fillStyle = sk; g.beginPath(); g.ellipse(fx, 1.5, 14.5, 14.5, 0, 0, 6.2832); g.fill();

    // Mostly it looks straight out at you. Sometimes it looks where it is going.
    var glance = still ? Math.max(0, Math.sin(nowT * 0.45) * 2.2 - 1.1) : 0;
    if (glance > 1) glance = 1;
    var gx = ux * 1.5 * glance, gy = uy * 1.1 * glance;
    var open = kind === 'sleepy' ? 0.45 : kind === 'spark' ? 1.25 : kind === 'smile' ? 0.8 : 1;

    for (e = -1; e <= 1; e += 2) {
      var ex = fx + e * 6.6, ey = -4.6;
      // the two eyes do not blink together
      var bt = still ? (nowT + (e > 0 ? 0.11 : 0)) % 4.3 : 1;
      var lidK = bt < 0.13 ? Math.abs(bt - 0.065) / 0.065 : 1;
      var hh = 2.7 * open * (0.12 + 0.88 * lidK);
      g.save();
      g.beginPath();
      g.moveTo(ex - 4.6, ey + 0.3); g.quadraticCurveTo(ex, ey - hh * 2, ex + 4.6, ey + 0.3);
      g.quadraticCurveTo(ex, ey + hh * 1.5, ex - 4.6, ey + 0.3); g.closePath();
      g.fillStyle = '#f6f1ea'; g.fill();
      g.clip();
      g.fillStyle = 'rgba(205,120,120,.35)';                                             // pink in the corners
      g.beginPath(); g.arc(ex - e * 4.6, ey + 0.5, 1.6, 0, 6.2832); g.fill();
      g.fillStyle = '#5d7f93'; g.beginPath(); g.arc(ex + gx, ey + gy, 2.5, 0, 6.2832); g.fill();
      g.strokeStyle = '#27343f'; g.lineWidth = 0.6; g.beginPath(); g.arc(ex + gx, ey + gy, 2.5, 0, 6.2832); g.stroke();
      g.fillStyle = '#0b0b12'; g.beginPath(); g.arc(ex + gx, ey + gy, kind === 'spark' ? 0.7 : 1.15, 0, 6.2832); g.fill();
      g.fillStyle = '#ffffff'; g.beginPath(); g.arc(ex + gx - 0.9, ey + gy - 0.9, 0.6, 0, 6.2832); g.fill();
      g.fillStyle = 'rgba(40,20,30,.22)'; g.fillRect(ex - 5, ey - 6, 10, 4.2);            // shadow under the lid
      g.restore();
      g.strokeStyle = '#2a1a22'; g.lineWidth = 0.9; g.lineCap = 'round';                   // lash line
      g.beginPath(); g.moveTo(ex - 4.6, ey + 0.3); g.quadraticCurveTo(ex, ey - hh * 2, ex + 4.6, ey + 0.3); g.stroke();
      g.strokeStyle = 'rgba(150,90,95,.45)'; g.lineWidth = 0.6;                            // crease above, bag below
      g.beginPath(); g.moveTo(ex - 4, ey - hh * 1.3 - 1.3); g.quadraticCurveTo(ex, ey - hh * 2 - 1.8, ex + 4, ey - hh * 1.3 - 1.3); g.stroke();
      g.beginPath(); g.moveTo(ex - 3.4, ey + hh + 1.5); g.quadraticCurveTo(ex, ey + hh + 2.6, ex + 3.4, ey + hh + 1.5); g.stroke();
      g.strokeStyle = 'rgba(70,45,45,.75)'; g.lineWidth = 1.1;                             // a brow, a hair too high
      g.beginPath(); g.moveTo(ex - 4.4, ey - 7.1 + e * 0.3); g.quadraticCurveTo(ex, ey - 8.6, ex + 4.4, ey - 7.3 - e * 0.3); g.stroke();
    }

    // nose: a bridge shadow and two nostrils
    g.strokeStyle = 'rgba(150,95,90,.55)'; g.lineWidth = 0.8;
    g.beginPath(); g.moveTo(fx + 0.8, -3); g.quadraticCurveTo(fx + 1.8, 1.2, fx + 2.4, 2.4); g.stroke();
    g.fillStyle = 'rgba(90,45,50,.7)';
    g.beginPath(); g.ellipse(fx - 1.3, 3, 0.8, 0.5, 0, 0, 6.2832); g.ellipse(fx + 1.4, 3, 0.8, 0.5, 0, 0, 6.2832); g.fill();

    // mouth
    var my = 8.2;
    if (kind === 'smile' || kind === 'spark') {
      var mw = kind === 'smile' ? 7 : 4.6;
      g.beginPath();
      g.moveTo(fx - mw, my - 1); g.quadraticCurveTo(fx, my + 0.4, fx + mw, my - 1);
      g.quadraticCurveTo(fx, my + 5.4, fx - mw, my - 1); g.closePath();
      g.fillStyle = '#5a1f2a'; g.fill();
      g.save(); g.clip();
      g.fillStyle = '#d98a8f'; g.fillRect(fx - mw, my - 1.4, mw * 2, 1.5);               // gums
      g.fillStyle = '#f7f3ea'; g.fillRect(fx - mw, my - 0.2, mw * 2, 2.5);               // a full row of teeth
      g.strokeStyle = 'rgba(120,110,110,.6)'; g.lineWidth = 0.4;
      g.beginPath();
      for (e = -3; e <= 3; e++) { g.moveTo(fx + e * (mw / 3.6), my - 0.4); g.lineTo(fx + e * (mw / 3.6), my + 2.4); }
      g.stroke();
      g.restore();
      g.strokeStyle = '#b25a66'; g.lineWidth = 1;
      g.beginPath(); g.moveTo(fx - mw, my - 1); g.quadraticCurveTo(fx, my + 0.4, fx + mw, my - 1);
      g.quadraticCurveTo(fx, my + 5.4, fx - mw, my - 1); g.stroke();
    } else {
      g.fillStyle = '#c4737c';                                                           // closed lips, with a bow
      g.beginPath();
      g.moveTo(fx - 4.6, my); g.quadraticCurveTo(fx - 2, my - 1.9, fx, my - 0.9); g.quadraticCurveTo(fx + 2, my - 1.9, fx + 4.6, my);
      g.quadraticCurveTo(fx, my + 3.2, fx - 4.6, my); g.closePath(); g.fill();
      g.strokeStyle = '#7d3945'; g.lineWidth = 0.7;
      g.beginPath(); g.moveTo(fx - 4.6, my); g.quadraticCurveTo(fx, my + (kind === 'sleepy' ? 1 : 0.5), fx + 4.6, my); g.stroke();
      g.fillStyle = 'rgba(255,255,255,.3)'; g.beginPath(); g.ellipse(fx + 0.6, my + 1.2, 1.6, 0.5, 0, 0, 6.2832); g.fill();
    }
    g.strokeStyle = 'rgba(150,95,90,.4)'; g.lineWidth = 0.6;                               // the groove under the nose
    g.beginPath(); g.moveTo(fx, 4.2); g.lineTo(fx, 6.6); g.stroke();
  }

  function mix(a, b, t) { return Math.round(a + (b - a) * t); }

  function drawSky(time) {
    var k = Math.max(0, Math.min(1, -cam.y / 3400));
    var deep = Math.max(0, Math.min(1, (-cam.y - 3400) / 30000));          // far above the roofs it goes black
    var dawn = Math.max(0, Math.min(1, (-cam.y - (Sim.END.floor - 9000)) / 9000));   // and warms toward the top
    // Low down, the sky is the colour of street lamps on haze.
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, 'rgb(' + mix(mix(20, 8, k), 2, deep) + ',' + mix(mix(20, 10, k), 3, deep) + ',' + mix(mix(52, 36, k), 12, deep) + ')');
    g.addColorStop(1, 'rgb(' + mix(mix(mix(104, 26, k), 5, deep), 70, dawn * 0.5) + ',' + mix(mix(mix(62, 30, k), 7, deep), 46, dawn * 0.5) + ',' +
      mix(mix(mix(84, 80, k), 24, deep), 50, dawn * 0.5) + ')');
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);

    // stars: hardly any over the street, more the higher it goes
    var fieldH = H * 2.2, oy = (-cam.y * 0.12 * sc) % fieldH, ox = -cam.x * 0.05 * sc;
    for (var i = 0; i < stars.length; i++) {
      var st = stars[i];
      var sx = ((st.x * W * 1.3 + ox) % (W * 1.3) + W * 1.3) % (W * 1.3) - W * 0.15;
      var sy = ((st.y * fieldH + oy) % fieldH + fieldH) % fieldH - fieldH * 0.25;
      if (sy < -4 || sy > H + 4) continue;
      var tw = reduceMotion ? 0.8 : 0.6 + 0.4 * Math.sin(time * 1.3 + st.ph);
      ctx.globalAlpha = Math.min(1, 0.1 + 0.6 * k + 0.4 * deep) * tw;
      ctx.fillStyle = st.warm ? '#f6e3a1' : '#dfe5fa';
      if (i % 19 === 3) {
        // a few of the stars are looking back
        var so = reduceMotion ? 1 : Math.min(1, Math.abs(Math.sin(time * 0.37 + st.ph)) * 7);
        ctx.strokeStyle = ctx.fillStyle; ctx.lineWidth = 1;
        ctx.beginPath(); ctx.ellipse(sx, sy, 6, Math.max(0.4, 3 * so), 0, 0, 6.2832); ctx.stroke();
        if (so > 0.5) { ctx.beginPath(); ctx.arc(sx + (W / 2 - sx) * 0.004, sy + (H / 2 - sy) * 0.004, 1.4, 0, 6.2832); ctx.fill(); }
        continue;
      }
      ctx.fillRect(sx, sy, st.size, st.size);
    }
    ctx.globalAlpha = 1;

    // a plane's lights crossing, once the rabbit is up where planes are
    if (deep > 0.02 && !reduceMotion) {
      var pt = (time * 0.035) % 1, pxl = W * 1.2 * pt - W * 0.1, pyl = H * (0.18 + 0.1 * Math.sin(Math.floor(time * 0.035) * 3.1));
      ctx.fillStyle = Math.sin(time * 6) > 0.6 ? '#ff5f57' : 'rgba(255,255,255,.75)';
      ctx.fillRect(pxl, pyl, 2.5, 2.5);
      ctx.fillStyle = Math.sin(time * 6 + 2) > 0.6 ? '#5df59a' : 'rgba(255,255,255,.3)';
      ctx.fillRect(pxl - 9, pyl + 1, 2, 2);
    }

    // the skyline: two rows of towers, the nearer one darker, a few windows lit
    for (var layer = 0; layer < 2; layer++) {
      var par = layer ? 0.42 : 0.26, base = H / 2 + (140 - cam.y * par) * sc - (layer ? 0 : 60 * sc);
      if (base - 700 * sc > H) continue;
      var bw = layer ? 96 : 74, off = cam.x * par + layer * 400;
      for (var bi = Math.floor(off / bw) - 1; (bi * bw - off) * sc < W; bi++) {
        var hv = hash(bi, layer * 9 + 1), hgt = 110 + hv * 260 + (hash(bi, layer + 40) < 0.12 ? 260 : 0);
        var px = (bi * bw - off) * sc, pw = (bw - 6) * sc, top = base - hgt * sc;
        if (top > H) continue;
        ctx.fillStyle = layer ? '#0e1130' : '#15183c';
        ctx.fillRect(px, top, pw, H - top + 2);
        var rows = Math.min(14, Math.floor(hgt / 30));
        for (var ry = 0; ry < rows; ry++) {
          for (var rx = 0; rx < 3; rx++) {
            var lv = hash(bi * 3 + rx, ry + layer * 100);
            if (lv > 0.26) continue;
            ctx.fillStyle = lv < 0.19 ? 'rgba(255,207,122,' + (layer ? '.55' : '.4') + ')' : 'rgba(150,200,255,' + (layer ? '.5' : '.35') + ')';
            ctx.fillRect(px + (10 + rx * ((bw - 26) / 2.6)) * sc, top + (12 + ry * 28) * sc, 9 * sc, 13 * sc);
          }
        }
        if (hash(bi, layer + 70) < 0.3) {                                                 // a red light on some of the roofs
          ctx.fillStyle = reduceMotion || Math.sin(time * 2 + bi) > 0 ? '#ff5f57' : '#5a1f24';
          ctx.fillRect(px + pw / 2 - 1.5, top - 6 * sc, 3, 3);
        }
      }
    }
  }

  // A checkpoint is a street lamp standing on the step. It is dark until the
  // rabbit has rested there, and lit from then on.
  function drawMark(c, lit) {
    var x = c.x + 34, y = -(c.h - C.BODY_R);
    ctx.strokeStyle = '#3a3f58'; ctx.lineWidth = 4; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y - 70); ctx.quadraticCurveTo(x, y - 84, x - 14, y - 84); ctx.lineTo(x - 22, y - 84); ctx.stroke();
    ctx.fillStyle = '#2b2f44'; rr(x - 36, y - 89, 22, 8, 3); ctx.fill();
    if (lit) {
      ctx.save(); ctx.globalCompositeOperation = 'lighter';
      glow(x - 25, y - 60, 84, '255,205,120', reduceMotion ? 0.3 : 0.27 + 0.03 * Math.sin(nowT * 3.1 + c.h));
      ctx.restore();
    }
    ctx.fillStyle = lit ? '#fff0bd' : '#4a4f78'; ctx.fillRect(x - 34, y - 82, 18, 3);
    ctx.fillStyle = '#3a3f58'; ctx.fillRect(x - 6, y - 5, 12, 5);
  }

  // A false step looks like any other, almost. Touched, it shudders, then
  // drops out of the picture, and fades back in a while later.
  function drawTrap(p) {
    var tt = s.traps[p.id];
    if (tt === undefined) {
      // the one tell: it is not quite still
      if (reduceMotion) { ctx.globalAlpha = 0.86; drawPoly(p); ctx.globalAlpha = 1; return; }
      ctx.save();
      ctx.translate(Math.sin(nowT * 0.9 + p.id) * 1.4, Math.cos(nowT * 1.3 + p.id * 2.1) * 1.1);
      drawPoly(p);
      ctx.restore();
      return;
    }
    var hold = C.TRAP_HOLD, a = 1, dy = 0, dx = 0;
    if (tt <= hold) { if (!reduceMotion) { dx = (Math.random() - 0.5) * 5; dy = (Math.random() - 0.5) * 3; } }
    else if (tt < hold + 1.1) { var ft = tt - hold; dy = 0.5 * C.G * ft * ft; a = 1 - ft / 1.1; }
    else if (tt > C.TRAP_BACK - 0.5) a = Math.min(1, (tt - (C.TRAP_BACK - 0.5)) / 0.5) * 0.6;
    else return;
    ctx.save();
    ctx.globalAlpha = Math.max(0, a);
    ctx.translate(dx, dy);
    drawPoly(p);
    ctx.restore();
  }

  function draw(time) {
    nowT = time;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawSky(time);

    ctx.save();
    ctx.translate(W / 2, H / 2); ctx.scale(sc, sc); ctx.translate(-cam.x, -cam.y);
    view.x0 = cam.x - W / sc / 2; view.x1 = cam.x + W / sc / 2; view.y0 = cam.y - H / sc / 2; view.y1 = cam.y + H / sc / 2;
    var vw = W / sc, vh = H / sc, x0 = cam.x - vw / 2 - 260, x1 = cam.x + vw / 2 + 260, y0 = cam.y - vh / 2 - 700, y1 = cam.y + vh / 2 + 300;

    var low = y1 > -3700;                                 // is anything below the moon in view?
    if (low) drawBackdrop();
    for (var i = 0; i < polys.length; i++) {
      var p = polys[i];
      if (p.maxX < x0 || p.minX > x1 || p.maxY < y0 || p.minY > y1) continue;
      if (p.trap) drawTrap(p); else drawPoly(p);
    }
    if (low) drawSignals();
    for (i = 0; i < CPS.length; i++) {
      var cq = CPS[i];
      if (cq.moon || -cq.h < y0 || -cq.h > y1) continue;
      drawMark(cq, i < game.cpN);
    }

    for (i = 0; i < particles.length; i++) {
      var q = particles[i], a = 1 - q.t / q.life;
      ctx.fillStyle = q.col + (0.5 * a).toFixed(3) + ')';
      ctx.beginPath(); ctx.arc(q.x, q.y, 2 + 3 * (1 - a), 0, 6.2832); ctx.fill();
    }

    if (s.stuck > 0) {
      // Half inside the wall and fighting the solver: it snaps between two
      // places every frame, and now and then a frame comes out stretched.
      var deep = frameNo % 2 ? 15 : -2, rnd = Math.random;
      if (reduceMotion) {
        drawRabbitOn(ctx, s.x - s.stuckNx * 12, s.y, s.tx, s.ty, ear, look, 0, 0.5 * s.stuckNx);
      } else {
        ctx.save();
        ctx.translate(s.x - s.stuckNx * deep + (rnd() - 0.5) * 5, s.y + (rnd() - 0.5) * 7);
        if (rnd() < 0.14) { ctx.rotate(rnd() * 6.2832); ctx.scale(1.6 + rnd() * 3.2, 0.22 + rnd() * 0.3); }
        drawRabbitOn(ctx, 0, 0, s.tx - s.x + (rnd() - 0.5) * 46, s.ty - s.y + (rnd() - 0.5) * 46,
          (rnd() - 0.5) * 2.4, rnd() < 0.5 ? 1 : -1, 0, (rnd() - 0.5) * 1.5);
        ctx.restore();
        if (rnd() < 0.3) {                                                               // a stray copy, a frame behind
          ctx.globalAlpha = 0.3;
          drawRabbitOn(ctx, s.x + (rnd() - 0.5) * 70, s.y + (rnd() - 0.5) * 50, s.tx, s.ty, ear, look, 0, rnd() * 6.2832);
          ctx.globalAlpha = 1;
        }
      }
    } else {
      drawRabbitOn(ctx, s.x, s.y, s.tx, s.ty, ear, look, squash, spin);
    }
    if (pigeon) drawPigeon(pigeon);

    // where the hand is asking the pestle to go
    if (running) {
      var al = Math.sqrt(aim.x * aim.x + aim.y * aim.y) || 1, m = Math.min(al, C.POLE_MAX) / al;
      ctx.strokeStyle = 'rgba(246,227,161,.5)'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(s.x + aim.x * m, s.y + aim.y * m, 5, 0, 6.2832); ctx.stroke();
    }
    ctx.restore();

    // vignette
    var vg = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.45, W / 2, H / 2, Math.max(W, H) * 0.8);
    vg.addColorStop(0, 'rgba(6,8,26,0)'); vg.addColorStop(1, 'rgba(6,8,26,.55)');
    ctx.fillStyle = vg; ctx.fillRect(0, 0, W, H);
  }

  // ------------------------------------------------------------------ loop

  var last = 0;
  function frame(now) {
    var dt = Math.min(0.05, (now - last) / 1000 || 0);
    last = now;
    if (running && !document.hidden) tick(dt);

    // ears and face follow the motion even on the title card
    var earTarget = Math.max(-0.7, Math.min(0.7, -s.vx * 0.0016));
    earV += ((earTarget - ear) * 90 - earV * 9) * dt; ear += earV * dt;
    if (Math.abs(s.dx) > 14) look = s.dx > 0 ? 1 : -1;
    squash *= Math.exp(-dt * 9);
    frameNo++;
    if (!(s.knock > 0 && !s.ground)) {                    // back upright, the short way round
      spin = Math.atan2(Math.sin(spin), Math.cos(spin)) * Math.exp(-dt * 7);
    }
    for (var i = particles.length - 1; i >= 0; i--) {
      var q = particles[i];
      q.t += dt; q.x += q.vx * dt; q.y += q.vy * dt; q.vy += 160 * dt;
      if (q.t >= q.life) particles.splice(i, 1);
    }

    cameraTarget(_ct);
    var f = reduceMotion ? 1 : 1 - Math.exp(-dt * 7);
    cam.x += (_ct.x - cam.x) * f; cam.y += (_ct.y - cam.y) * f;

    draw(now / 1000);
    updateHud();
    requestAnimationFrame(frame);
  }

  // ------------------------------------------------------------------ boot

  function start(hotData) {
    try { setSkin(JSON.parse(localStorage.getItem(LOOK_KEY) || 'null')); } catch (e) { /* keep the default look */ }
    if (hotData && hotData.skin) setSkin(hotData.skin);
    loadPhoto();
    if (!(hotData && restore(hotData))) restore(loadSaved());
    setSoundButton();
    resize(); snapCamera();
    openIntro();
    requestAnimationFrame(function (t) { last = t; frame(t); });
  }

  window.addEventListener('resize', function () { resize(); if (!$('dress').hidden) renderPreview(); });
  document.addEventListener('visibilitychange', function () { if (document.hidden) save(); });
  window.addEventListener('pagehide', save);

  var hot = window.claude && window.claude.hot;
  if (hot && hot.snapshot) hot.snapshot(snapshot);
  if (hot && hot.ready) hot.ready(start);
  else start(hot && hot.data ? hot.data : null);
})();
