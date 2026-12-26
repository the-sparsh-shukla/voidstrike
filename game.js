"use strict";
/* VOIDSTRIKE — a tiny FPS built from scratch.
   How it works, in plain words:
   1. The arena is a grid of cells. '#' is a wall, '.' is open floor.
   2. To draw the 3D view we cast one ray per screen column (classic
      raycasting). A ray walks the grid until it hits a wall; how far
      it travelled sets the wall height on screen. Further = shorter.
   3. Walls are textured with 64x64 canvases painted in code (bricks,
      panels, hazard stripes, stone). Enemies and pickups are sprites
      also painted in code, drawn as billboards that face you.
   4. Sounds are oscillators + noise from WebAudio. No audio files.
   5. Enemies find their way with A* pathfinding over the same grid:
      a route to you, recomputed as you move, followed smoothly round
      corners. If they can see you, they skip the route and charge.
   No engine, no build step, no external assets. Just HTML/CSS/JS. */

// ---------- the arena ----------
const MAP = [
  "################",
  "#......#.......#",
  "#.####.#..##...#",
  "#.#....#..#..#.#",
  "#.#.##....##.#.#",
  "#...#..##..#.#.#",
  "###.#..##..#...#",
  "#....#.....#.#.#",
  "#.##.#.###.#.#.#",
  "#..#...#...#...#",
  "#..#.###.#.###.#",
  "#..#.....#.....#",
  "#.##.#####.###.#",
  "#......#.......#",
  "#..#...#...#...#",
  "################"
];
const MAP_W = MAP[0].length, MAP_H = MAP.length;
const FOV = 0.66; // radians, about 66 degrees across the screen

function cellAt(cx, cy) {
  if (cx < 0 || cy < 0 || cx >= MAP_W || cy >= MAP_H) return "#";
  return MAP[cy][cx];
}
function isWallAt(wx, wy) { return cellAt(Math.floor(wx), Math.floor(wy)) === "#"; }

// cells the player can actually reach (so spawns/pickups are never sealed in)
const REACHABLE = (() => {
  const seen = new Set(["1,1"]), out = [], q = [[1, 1]];
  while (q.length) {
    const [x, y] = q.shift();
    out.push({ x: x + 0.5, y: y + 0.5, cx: x, cy: y });
    for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
      const nx = x + dx, ny = y + dy, k = nx + "," + ny;
      if (!seen.has(k) && cellAt(nx, ny) !== "#") { seen.add(k); q.push([nx, ny]); }
    }
  }
  return out;
})();

// ---------- canvas helpers ----------
function makeCanvas(w, h) { const c = document.createElement("canvas"); c.width = w; c.height = h; return c; }

// procedural wall textures (painted, not images)
function makeWallTextures() {
  const tex = [];
  // 0: blue bricks
  let c = makeCanvas(64, 64), g = c.getContext("2d");
  g.fillStyle = "#1d2f45"; g.fillRect(0, 0, 64, 64);
  for (let row = 0; row < 4; row++) {
    const off = (row % 2) * 16;
    for (let col = -1; col < 3; col++) {
      g.fillStyle = row % 2 ? "#2b425f" : "#243850";
      g.fillRect(col * 32 + off + 2, row * 16 + 2, 28, 12);
      g.fillStyle = "rgba(255,255,255,.10)"; g.fillRect(col * 32 + off + 2, row * 16 + 2, 28, 3);
    }
  }
  tex.push(c);
  // 1: metal panels with cyan seams + rivets
  c = makeCanvas(64, 64); g = c.getContext("2d");
  g.fillStyle = "#12333d"; g.fillRect(0, 0, 64, 64);
  g.strokeStyle = "#22d3ee"; g.lineWidth = 2; g.strokeRect(4, 4, 56, 56);
  g.strokeStyle = "rgba(103,232,249,.55)"; g.beginPath(); g.moveTo(32, 4); g.lineTo(32, 60); g.stroke();
  g.fillStyle = "#a5f3fc";
  for (const [x, y] of [[9,9],[55,9],[9,55],[55,55],[32,32]]) { g.beginPath(); g.arc(x, y, 3, 0, 7); g.fill(); }
  tex.push(c);
  // 2: hazard stripes
  c = makeCanvas(64, 64); g = c.getContext("2d");
  g.fillStyle = "#151a26"; g.fillRect(0, 0, 64, 64);
  g.fillStyle = "#b45309";
  for (let i = -2; i < 6; i++) { g.save(); g.translate(i * 24, 0); g.rotate(Math.PI / 4); g.fillRect(0, -20, 12, 110); g.restore(); }
  g.fillStyle = "rgba(0,0,0,.35)"; g.fillRect(0, 0, 64, 6); g.fillRect(0, 58, 64, 6);
  tex.push(c);
  // 3: purple stone blocks
  c = makeCanvas(64, 64); g = c.getContext("2d");
  g.fillStyle = "#241d3d"; g.fillRect(0, 0, 64, 64);
  const shades = ["#352b57", "#2d2449", "#3d3263", "#2a2145"];
  let n = 0;
  for (let y = 0; y < 4; y++) for (let x = 0; x < 2; x++) {
    g.fillStyle = shades[n++ % 4]; g.fillRect(x * 32 + 2, y * 16 + 2, 28, 12);
  }
  g.strokeStyle = "rgba(167,139,250,.5)"; g.lineWidth = 1;
  g.beginPath(); g.moveTo(10, 20); g.lineTo(22, 30); g.lineTo(16, 42); g.stroke();
  tex.push(c);
  return tex;
}
const WALL_TEX = makeWallTextures();

// procedural enemy sprites: two walk frames per type, drawn with shapes
function makeEnemySprite(type, frame) {
  const c = makeCanvas(128, 128), g = c.getContext("2d");
  const legSwing = frame === 0 ? 5 : -5;
  if (type === "brute") {
    g.fillStyle = "#3b1454"; // legs
    g.fillRect(38, 96 + Math.max(0, legSwing), 16, 28); g.fillRect(74, 96 + Math.max(0, -legSwing), 16, 28);
    g.fillStyle = "#5b21b6"; // bulky body
    g.beginPath(); g.roundRect(26, 48, 76, 56, 14); g.fill();
    g.fillStyle = "#7c3aed"; g.beginPath(); g.roundRect(34, 56, 60, 30, 10); g.fill();
    g.fillStyle = "#2e1065"; // shoulder pads + arms
    g.beginPath(); g.arc(28, 58, 15, 0, 7); g.fill(); g.beginPath(); g.arc(100, 58, 15, 0, 7); g.fill();
    g.fillRect(12, 62, 14, 34); g.fillRect(102, 62, 14, 34);
    g.fillStyle = "#c4b5fd"; // claws
    g.beginPath(); g.moveTo(12, 96); g.lineTo(20, 108); g.lineTo(26, 96); g.fill();
    g.beginPath(); g.moveTo(102, 96); g.lineTo(110, 108); g.lineTo(116, 96); g.fill();
    g.fillStyle = "#4c1d95"; // head
    g.beginPath(); g.arc(64, 36, 24, 0, 7); g.fill();
    g.fillStyle = "#ddd6fe"; // horns
    g.beginPath(); g.moveTo(46, 22); g.lineTo(38, 4); g.lineTo(56, 14); g.fill();
    g.beginPath(); g.moveTo(82, 22); g.lineTo(90, 4); g.lineTo(72, 14); g.fill();
    g.fillStyle = "#fbbf24"; // glowing eyes
    g.beginPath(); g.arc(55, 36, 5, 0, 7); g.fill(); g.beginPath(); g.arc(73, 36, 5, 0, 7); g.fill();
    g.fillStyle = "#fecdd3"; g.fillRect(52, 48, 24, 5); // toothy mouth line
  } else {
    g.fillStyle = "#7f1d1d"; // legs
    g.fillRect(44, 92 + Math.max(0, legSwing), 12, 30); g.fillRect(72, 92 + Math.max(0, -legSwing), 12, 30);
    g.fillStyle = "#b91c1c"; // body
    g.beginPath(); g.roundRect(38, 52, 52, 48, 12); g.fill();
    g.fillStyle = "#ef4444"; g.beginPath(); g.roundRect(46, 60, 36, 26, 9); g.fill();
    g.strokeStyle = "#991b1b"; g.lineWidth = 9; g.lineCap = "round"; // arms
    g.beginPath(); g.moveTo(40, 62); g.lineTo(24, 84 + (frame ? 4 : -2)); g.stroke();
    g.beginPath(); g.moveTo(88, 62); g.lineTo(104, 84 + (frame ? -2 : 4)); g.stroke();
    g.fillStyle = "#dc2626"; // head
    g.beginPath(); g.arc(64, 38, 20, 0, 7); g.fill();
    g.fillStyle = "#fecaca"; // horns
    g.beginPath(); g.moveTo(50, 26); g.lineTo(42, 8); g.lineTo(58, 18); g.fill();
    g.beginPath(); g.moveTo(78, 26); g.lineTo(86, 8); g.lineTo(70, 18); g.fill();
    g.fillStyle = "#fde047"; // eyes
    g.beginPath(); g.arc(56, 38, 4.5, 0, 7); g.fill(); g.beginPath(); g.arc(72, 38, 4.5, 0, 7); g.fill();
    g.fillStyle = "#fff"; // fangs
    g.beginPath(); g.moveTo(54, 48); g.lineTo(58, 56); g.lineTo(62, 48); g.fill();
    g.beginPath(); g.moveTo(66, 48); g.lineTo(70, 56); g.lineTo(74, 48); g.fill();
  }
  return c;
}
const ENEMY_SPRITES = {
  chaser: [makeEnemySprite("chaser", 0), makeEnemySprite("chaser", 1)],
  brute: [makeEnemySprite("brute", 0), makeEnemySprite("brute", 1)]
};

function makePickupSprite(kind) {
  const c = makeCanvas(64, 64), g = c.getContext("2d");
  if (kind === "health") {
    g.shadowColor = "#f43f5e"; g.shadowBlur = 12;
    g.fillStyle = "#f8fafc"; g.beginPath(); g.roundRect(10, 14, 44, 36, 7); g.fill();
    g.shadowBlur = 0; g.fillStyle = "#e11d48";
    g.fillRect(27, 20, 10, 24); g.fillRect(20, 27, 24, 10);
  } else {
    g.shadowColor = "#eab308"; g.shadowBlur = 12;
    g.fillStyle = "#3f6212"; g.beginPath(); g.roundRect(8, 22, 48, 28, 5); g.fill();
    g.shadowBlur = 0; g.fillStyle = "#854d0e"; g.fillRect(8, 22, 48, 9);
    g.fillStyle = "#fde047";
    for (let i = 0; i < 4; i++) g.fillRect(14 + i * 11, 36, 6, 12);
  }
  return c;
}
const PICKUP_SPRITES = { health: makePickupSprite("health"), ammo: makePickupSprite("ammo") };

// ---------- tiny sound synth (WebAudio, no files) ----------
let actx = null, muted = false;
function ensureAudio() {
  if (!actx) { try { actx = new (window.AudioContext || window.webkitAudioContext)(); } catch (e) { actx = null; } }
  if (actx && actx.state === "suspended") actx.resume();
}
function tone(f0, f1, dur, type, vol, delay) {
  if (!actx || muted) return;
  const t = actx.currentTime + (delay || 0);
  const o = actx.createOscillator(), g = actx.createGain();
  o.type = type || "square"; o.frequency.setValueAtTime(f0, t);
  o.frequency.exponentialRampToValueAtTime(Math.max(20, f1), t + dur);
  g.gain.setValueAtTime(vol || 0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  o.connect(g); g.connect(actx.destination); o.start(t); o.stop(t + dur + 0.03);
}
function noiseBurst(dur, vol, freq) {
  if (!actx || muted) return;
  const len = Math.floor(actx.sampleRate * dur), buf = actx.createBuffer(1, len, actx.sampleRate);
  const d = buf.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
  const s = actx.createBufferSource(); s.buffer = buf;
  const f = actx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = freq || 1800;
  const g = actx.createGain(); g.gain.setValueAtTime(vol, actx.currentTime);
  g.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + dur);
  s.connect(f); f.connect(g); g.connect(actx.destination); s.start();
}
const sfx = {
  shoot() { noiseBurst(0.13, 0.28, 2600); tone(190, 45, 0.11, "sawtooth", 0.16); },
  empty() { tone(900, 700, 0.05, "square", 0.08); },
  hit() { tone(1400, 900, 0.06, "square", 0.12); },
  die() { tone(420, 40, 0.32, "sawtooth", 0.18); noiseBurst(0.22, 0.14, 700); },
  hurt() { tone(140, 60, 0.18, "sawtooth", 0.22); },
  pickup() { tone(660, 660, 0.09, "sine", 0.16); tone(990, 990, 0.14, "sine", 0.16, 0.09); },
  wave() { tone(330, 330, 0.12, "square", 0.12); tone(440, 440, 0.12, "square", 0.12, 0.12); tone(660, 880, 0.2, "square", 0.13, 0.24); },
  over() { tone(392, 392, 0.25, "triangle", 0.18); tone(311, 311, 0.25, "triangle", 0.18, 0.25); tone(196, 90, 0.5, "triangle", 0.18, 0.5); }
};

// ---------- game state ----------
const canvas = document.getElementById("game");
const ctx = canvas.getContext("2d");
const mm = document.getElementById("minimap");
const mmCtx = mm.getContext("2d");
const el = id => document.getElementById(id);
const hud = el("hud");

let state = "menu"; // menu | playing | paused | over
let player, enemies, pickups, particles, spawnQueue, wave, nextWaveAt, lastPickupAt;
let keys = new Set(), fireHeld = false, touchTurn = 0, joyVec = { x: 0, y: 0 };
let lastFireAt = -999, muzzleUntil = 0, hitUntil = 0, hurtUntil = 0, tracer = null, msgUntil = 0, emptyClickUntil = 0;
let viewW = 960, viewH = 540, dprScale = 1, nowMs = 0;
let enemySeq = 0;

function resetPlayer() {
  player = { x: 1.5, y: 1.5, dir: 0, hp: 100, ammo: 30, score: 0, kills: 0 };
  enemies = []; pickups = []; particles = []; spawnQueue = [];
  wave = 0; nextWaveAt = 0; lastPickupAt = performance.now();
  tracer = null; fireHeld = false; keys.clear();
}
resetPlayer();

function farCells(minDist) {
  return REACHABLE.filter(c => Math.hypot(c.x - player.x, c.y - player.y) >= (minDist || 7));
}
function randomFarCell(minDist) {
  const cells = farCells(minDist);
  const c = cells.length ? cells[Math.floor(Math.random() * cells.length)] : REACHABLE[REACHABLE.length - 1];
  return { x: c.x + (Math.random() - 0.5) * 0.8, y: c.y + (Math.random() - 0.5) * 0.8 };
}
function placePickup(kind, x, y) {
  const p = (x !== undefined) ? { x, y } : randomFarCell(4);
  pickups.push({ kind, x: p.x, y: p.y, bornAt: nowMs, life: 26000 });
}
function startWave(n) {
  wave = n;
  const total = 3 + n;                       // wave 1 = 4, grows each wave
  const brutes = n >= 2 ? Math.min(4, Math.floor(n / 2)) : 0;
  spawnQueue = [];
  for (let i = 0; i < total; i++) spawnQueue.push(i < brutes ? "brute" : "chaser");
  // shuffle a bit so brutes are not always first
  spawnQueue.sort(() => Math.random() - 0.5);
  nextWaveAt = nowMs + 600;
  placePickup("health"); placePickup("ammo");
  showMsg("WAVE " + n, 2200); sfx.wave();
}
function spawnEnemy(type) {
  const p = randomFarCell(7);
  const brute = type === "brute";
  enemies.push({
    id: ++enemySeq, type, x: p.x, y: p.y,
    hp: brute ? 120 + (wave - 1) * 20 : 50 + (wave - 1) * 8,
    maxHp: brute ? 120 + (wave - 1) * 20 : 50 + (wave - 1) * 8,
    speed: brute ? 0.78 + wave * 0.05 : 1.05 + wave * 0.09,
    dmg: brute ? 18 : 9, score: brute ? 250 : 100,
    nextHitAt: 0, walkPhase: Math.random() * 6,
    path: null, pathTarget: null, pathAt: -10000, los: false, losAt: 0,
    stuckX: p.x, stuckY: p.y, stuckSince: 0
  });
}

// ---------- movement / collision ----------
function canStand(x, y, r) {
  return !isWallAt(x - r, y - r) && !isWallAt(x + r, y - r) && !isWallAt(x - r, y + r) && !isWallAt(x + r, y + r);
}
function tryMove(ent, dx, dy, r) {
  if (canStand(ent.x + dx, ent.y, r)) ent.x += dx;
  if (canStand(ent.x, ent.y + dy, r)) ent.y += dy;
}
// DDA raycast against the grid. dirX/dirY need not be normalised.
function castRay(dirX, dirY) {
  let mapX = Math.floor(player.x), mapY = Math.floor(player.y);
  const dDX = Math.abs(1 / (dirX || 1e-9)), dDY = Math.abs(1 / (dirY || 1e-9));
  let stepX, stepY, sideX, sideY;
  if (dirX < 0) { stepX = -1; sideX = (player.x - mapX) * dDX; } else { stepX = 1; sideX = (mapX + 1 - player.x) * dDX; }
  if (dirY < 0) { stepY = -1; sideY = (player.y - mapY) * dDY; } else { stepY = 1; sideY = (mapY + 1 - player.y) * dDY; }
  let side = 0, hitX = mapX, hitY = mapY;
  for (let i = 0; i < 64; i++) {
    if (sideX < sideY) { sideX += dDX; mapX += stepX; side = 0; } else { sideY += dDY; mapY += stepY; side = 1; }
    hitX = mapX; hitY = mapY;
    if (cellAt(mapX, mapY) === "#") break;
  }
  let dist;
  if (side === 0) dist = (mapX - player.x + (1 - stepX) / 2) / dirX;
  else dist = (mapY - player.y + (1 - stepY) / 2) / dirY;
  if (!isFinite(dist) || dist < 0) dist = (sideX - dDX);
  const wallX = side === 0 ? player.y + dist * dirY : player.x + dist * dirX;
  return { dist: Math.abs(dist), side, mapX: hitX, mapY: hitY, wallX: wallX - Math.floor(wallX) };
}
function angleWrap(a) { while (a > Math.PI) a -= Math.PI * 2; while (a < -Math.PI) a += Math.PI * 2; return a; }

// ---------- enemy navigation (grid pathfinding) ----------
// Enemies used to walk in a straight line at you, so a wall between you
// and them meant they shoved against it forever. Now, when the way is
// blocked, each enemy follows a route computed with A* over the grid:
// cells are steps, walls are blocked, and a diagonal step is only
// allowed when both side cells are open (no cutting wall corners).
// The route is then smoothed: corners are skipped only where the
// straight line is genuinely walkable at body radius. When an enemy
// can actually see you, no route is needed, it charges directly.
const NAV_RADIUS = 0.32; // matches the radius enemies move with (tryMove)
function hasLineOfSight(x1, y1, x2, y2, r) {
  const dist = Math.hypot(x2 - x1, y2 - y1);
  const steps = Math.max(1, Math.ceil(dist / 0.2));
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    if (!canStand(x1 + (x2 - x1) * t, y1 + (y2 - y1) * t, r)) return false;
  }
  return true;
}
function nearestOpenCell(cx, cy) {
  if (cellAt(cx, cy) !== "#") return { cx, cy };
  for (let ring = 1; ring <= 3; ring++) {
    for (let dy = -ring; dy <= ring; dy++) for (let dx = -ring; dx <= ring; dx++) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
      if (cellAt(cx + dx, cy + dy) !== "#") return { cx: cx + dx, cy: cy + dy };
    }
  }
  return { cx, cy };
}
// A* over the grid from (sx, sy) to (tx, ty). Returns world points:
// cell centres along the route, finishing exactly on the target spot.
function findPath(sx, sy, tx, ty) {
  const start = nearestOpenCell(Math.floor(sx), Math.floor(sy));
  const goal = nearestOpenCell(Math.floor(tx), Math.floor(ty));
  const heur = (x, y) => {
    const dx = Math.abs(x - goal.cx), dy = Math.abs(y - goal.cy);
    return Math.max(dx, dy) + (Math.SQRT2 - 1) * Math.min(dx, dy);
  };
  const open = [{ x: start.cx, y: start.cy, g: 0, f: heur(start.cx, start.cy), parent: null }];
  const gScore = new Map([[start.cy * MAP_W + start.cx, 0]]);
  const closed = new Set();
  let found = null;
  while (open.length) {
    let best = 0;
    for (let i = 1; i < open.length; i++) if (open[i].f < open[best].f) best = i;
    const cur = open.splice(best, 1)[0];
    const ck = cur.y * MAP_W + cur.x;
    if (closed.has(ck)) continue;
    closed.add(ck);
    if (cur.x === goal.cx && cur.y === goal.cy) { found = cur; break; }
    for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[1,-1],[-1,1],[-1,-1]]) {
      const nx = cur.x + dx, ny = cur.y + dy;
      if (cellAt(nx, ny) === "#") continue;
      const diag = dx !== 0 && dy !== 0;
      if (diag && (cellAt(cur.x + dx, cur.y) === "#" || cellAt(cur.x, cur.y + dy) === "#")) continue;
      const nk = ny * MAP_W + nx;
      if (closed.has(nk)) continue;
      const ng = cur.g + (diag ? Math.SQRT2 : 1);
      if (ng < (gScore.get(nk) ?? Infinity)) {
        gScore.set(nk, ng);
        open.push({ x: nx, y: ny, g: ng, f: ng + heur(nx, ny), parent: cur });
      }
    }
  }
  if (!found) return [];
  const cells = [];
  for (let n = found; n; n = n.parent) cells.push({ x: n.x, y: n.y });
  cells.reverse();
  const pts = cells.slice(1).map(c => ({ x: c.x + 0.5, y: c.y + 0.5 }));
  pts.push({ x: tx, y: ty });
  return pts;
}
// Trim bends out of a route: from each anchor point, jump to the
// farthest route point reachable in a straight, walkable line.
function smoothPath(points, fromX, fromY) {
  const out = [];
  let ax = fromX, ay = fromY, i = 0;
  while (i < points.length) {
    let j = points.length - 1;
    while (j > i && !hasLineOfSight(ax, ay, points[j].x, points[j].y, NAV_RADIUS)) j--;
    out.push({ x: points[j].x, y: points[j].y });
    ax = points[j].x; ay = points[j].y; i = j + 1;
  }
  return out;
}
function refreshEnemyPath(e) {
  e.path = smoothPath(findPath(e.x, e.y, player.x, player.y), e.x, e.y);
  e.pathTarget = { cx: Math.floor(player.x), cy: Math.floor(player.y) };
  e.pathAt = nowMs;
}

// ---------- messages / HUD ----------
function showMsg(text, dur) {
  el("msg").textContent = text; msgUntil = nowMs + (dur || 1800);
}
const hudCache = {};
function setText(id, val) { if (hudCache[id] !== val) { hudCache[id] = val; el(id).textContent = val; } }
function updateHUD() {
  setText("hpNum", String(Math.max(0, Math.ceil(player.hp))));
  setText("ammoNum", String(player.ammo));
  setText("scoreNum", String(player.score));
  setText("waveNum", String(Math.max(1, wave)));
  setText("leftNum", (enemies.length + spawnQueue.length) + " enemies left");
  el("hpBar").style.width = Math.max(0, Math.min(100, player.hp)) + "%";
  el("hitmarker").className = nowMs < hitUntil ? "show" : "";
  el("damageFlash").className = (nowMs < hurtUntil || player.hp <= 25) ? "show" : "";
  if (nowMs > msgUntil && el("msg").textContent) el("msg").textContent = "";
}

// ---------- shooting ----------
function tryFire() {
  if (state !== "playing") return;
  const now = performance.now();
  if (now - lastFireAt < 170) return;
  if (player.ammo <= 0) {
    if (now > emptyClickUntil) { emptyClickUntil = now + 350; sfx.empty(); showMsg("NO AMMO — grab a yellow box!", 1500); }
    return;
  }
  lastFireAt = now;
  player.ammo--;
  muzzleUntil = now + 65;
  sfx.shoot();
  const dx = Math.cos(player.dir), dy = Math.sin(player.dir);
  const wall = castRay(dx, dy);
  // nearest enemy close to the crosshair line, in front of the wall hit
  let best = null, bestD = 1e9;
  for (const e of enemies) {
    const rx = e.x - player.x, ry = e.y - player.y;
    const dist = Math.hypot(rx, ry);
    if (dist > wall.dist + 0.25 || dist > 18) continue;
    const diff = Math.abs(angleWrap(Math.atan2(ry, rx) - player.dir));
    const tol = Math.atan2(e.type === "brute" ? 0.55 : 0.42, Math.max(0.4, dist)) + 0.02;
    if (diff <= tol && dist < bestD) { best = e; bestD = dist; }
  }
  if (best) {
    best.hp -= 25;
    hitUntil = now + 130;
    sfx.hit();
    spawnParticles(best.x, best.y, best.type === "brute" ? "#c4b5fd" : "#fca5a5", 7);
    tracer = { until: now + 90, hit: true, x: best.x, y: best.y };
    if (best.hp <= 0) {
      best.dead = true;
      player.score += best.score; player.kills++;
      spawnParticles(best.x, best.y, "#fde047", 16);
      sfx.die();
      showMsg("+" + best.score + (best.type === "brute" ? " BRUTE DOWN!" : ""), 1300);
      if (Math.random() < 0.22) placePickup(player.hp < 60 ? "health" : "ammo", best.x, best.y);
    }
  } else {
    const hx = player.x + dx * wall.dist, hy = player.y + dy * wall.dist;
    spawnParticles(hx, hy, "#fde68a", 3);
    tracer = { until: now + 70, hit: false, x: hx, y: hy };
  }
}
function spawnParticles(x, y, color, n) {
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, sp = 0.4 + Math.random() * 1.4;
    particles.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 1, decay: 2.2 + Math.random() * 2, color });
  }
}

// ---------- update ----------
function update(dt) {
  if (state === "menu") { player.dir += dt * 0.12; return; }
  if (state !== "playing") return;
  const now = performance.now();

  // turning: arrows / touch buttons; mouse look handled in mousemove
  const turn = (keys.has("ArrowLeft") ? -1 : 0) + (keys.has("ArrowRight") ? 1 : 0) + touchTurn;
  if (turn) player.dir += turn * 2.5 * dt;

  // moving: WASD + arrows up/down + Q/E strafe + touch joystick
  let fwd = (keys.has("KeyW") || keys.has("ArrowUp") ? 1 : 0) - (keys.has("KeyS") || keys.has("ArrowDown") ? 1 : 0);
  let strafe = (keys.has("KeyD") || keys.has("KeyE") ? 1 : 0) - (keys.has("KeyA") || keys.has("KeyQ") ? 1 : 0);
  fwd += -joyVec.y; strafe += joyVec.x;
  const mag = Math.hypot(fwd, strafe);
  if (mag > 0.01) {
    const n = Math.min(1, mag);
    fwd = fwd / (mag || 1) * n; strafe = strafe / (mag || 1) * n;
    const sprint = (keys.has("ShiftLeft") || keys.has("ShiftRight")) ? 1.45 : 1;
    const sp = 3.3 * sprint * dt;
    const fx = Math.cos(player.dir), fy = Math.sin(player.dir);
    const rx = -fy, ry = fx;
    tryMove(player, (fx * fwd + rx * strafe) * sp, (fy * fwd + ry * strafe) * sp, 0.24);
  }

  if (fireHeld) tryFire();

  // spawn queue
  if (spawnQueue.length && now >= nextWaveAt) {
    spawnEnemy(spawnQueue.shift());
    nextWaveAt = now + 700;
  }
  // wave cleared?
  enemies = enemies.filter(e => !e.dead);
  if (!spawnQueue.length && enemies.length === 0 && wave > 0 && now >= (update._nextWaveAt || 0)) {
    player.score += 150; player.ammo += 8;
    update._nextWaveAt = now + 2200;
    showMsg("WAVE " + wave + " CLEAR!  +150  next wave soon…", 2100);
    const doneWave = wave;
    setTimeout(() => { if (state === "playing" && wave === doneWave) startWave(doneWave + 1); }, 2200);
  }

  // enemies chase: charge straight at you when the way is clear,
  // otherwise follow an A* route around the walls to you.
  for (const e of enemies) {
    // sight check, refreshed on a short staggered timer (not every frame)
    if (nowMs >= (e.losAt || 0)) {
      e.los = hasLineOfSight(e.x, e.y, player.x, player.y, NAV_RADIUS);
      e.losAt = nowMs + 90 + (e.id % 4) * 20;
    }
    let tx, ty, wobAmp;
    if (e.los) {
      tx = player.x; ty = player.y; wobAmp = 0.12;
    } else {
      wobAmp = 0.15;
      const pcx = Math.floor(player.x), pcy = Math.floor(player.y);
      const playerMoved = !e.pathTarget || e.pathTarget.cx !== pcx || e.pathTarget.cy !== pcy;
      const sincePath = nowMs - (e.pathAt || 0);
      if (!e.path || !e.path.length || (playerMoved && sincePath > 160) || sincePath > 480) {
        refreshEnemyPath(e);
      }
      // follow the route, skipping any waypoint already reached or visible
      while (e.path && e.path.length > 1) {
        const w0 = e.path[0], w1 = e.path[1];
        if (Math.hypot(w0.x - e.x, w0.y - e.y) < 0.38) { e.path.shift(); continue; }
        if (hasLineOfSight(e.x, e.y, w1.x, w1.y, NAV_RADIUS)) { e.path.shift(); continue; }
        break;
      }
      const wp = (e.path && e.path.length) ? e.path[0] : { x: pcx + 0.5, y: pcy + 0.5 };
      tx = wp.x; ty = wp.y;
    }
    const dx = tx - e.x, dy = ty - e.y;
    const dd = Math.hypot(dx, dy) || 0.001;
    const ux = dx / dd, uy = dy / dd;
    const wob = Math.sin(nowMs / 300 + e.id * 1.7) * wobAmp;
    tryMove(e, (ux - uy * wob) * e.speed * dt, (uy + ux * wob) * e.speed * dt, 0.32);
    e.walkPhase += dt * e.speed * 2.2;
    // stuck check: barely moved for a while while still far from you?
    // drop the route so the next frame computes a fresh one
    if (nowMs - (e.stuckSince || 0) > 750) {
      const movedFar = Math.hypot(e.x - (e.stuckX ?? e.x), e.y - (e.stuckY ?? e.y));
      const distNow = Math.hypot(player.x - e.x, player.y - e.y);
      if (movedFar < 0.12 && distNow > 1.1) { e.path = null; e.pathTarget = null; }
      e.stuckX = e.x; e.stuckY = e.y; e.stuckSince = nowMs;
    }
    // attack (distance measured after the move)
    const rx = player.x - e.x, ry = player.y - e.y;
    const dist = Math.hypot(rx, ry);
    if (dist < 0.9 && now > e.nextHitAt) {
      e.nextHitAt = now + 900;
      player.hp -= e.dmg;
      hurtUntil = now + 260;
      sfx.hurt();
      showMsg(e.type === "brute" ? "BRUTE HIT YOU! -" + e.dmg : "OUCH! -" + e.dmg, 1100);
      const kd = dist || 0.001;
      tryMove(e, -rx / kd * 0.35, -ry / kd * 0.35, 0.32); // knock the attacker back a touch
      if (player.hp <= 0) { player.hp = 0; gameOver(); return; }
    }
  }
  // gentle enemy separation so they don't stack into one blob
  for (let i = 0; i < enemies.length; i++) for (let j = i + 1; j < enemies.length; j++) {
    const a = enemies[i], b = enemies[j];
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy);
    if (d > 0.001 && d < 0.62) {
      const push = (0.62 - d) / 2;
      tryMove(a, -dx / d * push, -dy / d * push, 0.32);
      tryMove(b, dx / d * push, dy / d * push, 0.32);
    }
  }

  // pickups
  pickups = pickups.filter(p => nowMs - p.bornAt < p.life);
  for (const p of pickups) {
    if (Math.hypot(p.x - player.x, p.y - player.y) < 0.62) {
      p.taken = true;
      if (p.kind === "health") { player.hp = Math.min(100, player.hp + 30); showMsg("+30 HEALTH", 1300); }
      else { player.ammo += 12; showMsg("+12 AMMO", 1300); }
      sfx.pickup();
    }
  }
  pickups = pickups.filter(p => !p.taken);
  if (now - lastPickupAt > 18000) {
    lastPickupAt = now;
    if (!pickups.some(p => p.kind === "health")) placePickup("health");
    if (!pickups.some(p => p.kind === "ammo")) placePickup("ammo");
  }

  // particles
  for (const p of particles) { p.x += p.vx * dt; p.y += p.vy * dt; p.vx *= 0.92; p.vy *= 0.92; p.life -= p.decay * dt; }
  particles = particles.filter(p => p.life > 0);
}

// ---------- rendering ----------
function resize() {
  const w = canvas.clientWidth || window.innerWidth, h = canvas.clientHeight || window.innerHeight;
  dprScale = Math.min(1.5, window.devicePixelRatio || 1);
  canvas.width = Math.round(w * dprScale); canvas.height = Math.round(h * dprScale);
  viewW = w; viewH = h;
}
window.addEventListener("resize", resize);

function render() {
  const W = viewW, H = viewH, horizon = H / 2;
  ctx.setTransform(dprScale, 0, 0, dprScale, 0, 0);
  // ceiling + floor gradients (distance fog feel)
  let grad = ctx.createLinearGradient(0, 0, 0, horizon);
  grad.addColorStop(0, "#04050e"); grad.addColorStop(1, "#1c2547");
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, horizon);
  grad = ctx.createLinearGradient(0, horizon, 0, H);
  grad.addColorStop(0, "#2b1d3d"); grad.addColorStop(0.25, "#17102a"); grad.addColorStop(1, "#05060d");
  ctx.fillStyle = grad; ctx.fillRect(0, horizon, W, H - horizon);
  ctx.fillStyle = "rgba(103,232,249,.20)"; ctx.fillRect(0, horizon - 1, W, 2);

  const dirX = Math.cos(player.dir), dirY = Math.sin(player.dir);
  const planeLen = Math.tan(FOV / 2);
  const planeX = -dirY * planeLen, planeY = dirX * planeLen;
  const step = 2, cols = Math.ceil(W / step);
  const zbuf = new Array(cols).fill(99);

  for (let i = 0; i < cols; i++) {
    const x = i * step;
    const camX = 2 * (x / W) - 1;
    const rayX = dirX + planeX * camX, rayY = dirY + planeY * camX;
    const hit = castRay(rayX, rayY);
    // With dir + camera-plane rays, hit.dist is already the perpendicular
    // (fisheye-corrected) depth — that's what sets the wall height.
    const d = Math.max(0.05, hit.dist);
    zbuf[i] = d;
    const wallH = H / d;
    const top = horizon - wallH / 2;
    const tex = WALL_TEX[Math.abs(hit.mapX * 3 + hit.mapY * 7) % 4];
    let texX = Math.floor(hit.wallX * 64);
    if (texX < 0) texX = 0; if (texX > 63) texX = 63;
    ctx.drawImage(tex, texX, 0, 1, 64, x, top, step + 0.5, wallH);
    // distance shading + side shading
    let alpha = Math.min(0.86, d / 13);
    if (hit.side === 1) alpha += 0.16;
    ctx.fillStyle = "rgba(2,6,16," + Math.min(0.92, alpha).toFixed(3) + ")";
    ctx.fillRect(x, top, step + 0.5, wallH);
  }

  // sprites: pickups first (far ones painted behind enemies helps a bit), then enemies far->near
  const groundY = t => horizon + (H / t) * 0.5; // screen y of the floor at depth t (approx via wall projection)
  function drawBillboard(img, wx, wy, heightScale, bobY) {
    const relX = wx - player.x, relY = wy - player.y;
    const invDet = 1 / (planeX * dirY - dirX * planeY);
    const tX = invDet * (dirY * relX - dirX * relY);
    const tY = invDet * (-planeY * relX + planeX * relY);
    if (tY <= 0.12) return null;
    const screenX = (W / 2) * (1 + tX / tY);
    const sprH = (H / tY) * heightScale;
    const sprW = sprH * (img.width / img.height);
    const bottom = horizon + (H / tY) * 0.5 - (bobY || 0);
    const topY = bottom - sprH;
    const x0 = Math.floor(screenX - sprW / 2), x1 = Math.floor(screenX + sprW / 2);
    for (let sx = x0; sx < x1; sx += step) {
      const ci = Math.floor(sx / step);
      if (ci < 0 || ci >= cols || tY >= zbuf[ci]) continue;
      const srcX = ((sx - x0) / sprW) * img.width;
      const srcW = Math.max(1, (step / sprW) * img.width);
      ctx.drawImage(img, srcX, 0, srcW, img.height, sx, topY, step + 0.5, sprH);
    }
    return { screenX, topY, sprW, sprH, tY };
  }
  for (const p of pickups) {
    const age = nowMs - p.bornAt;
    if (p.life - age < 5000 && Math.floor(age / 180) % 2) continue; // blink before expiring
    const bob = Math.sin(nowMs / 280) * 3;
    drawBillboard(PICKUP_SPRITES[p.kind], p.x, p.y, 0.30, -6 - bob);
  }
  const sorted = [...enemies].sort((a, b) => {
    const da = (a.x - player.x) ** 2 + (a.y - player.y) ** 2;
    const db = (b.x - player.x) ** 2 + (b.y - player.y) ** 2;
    return db - da;
  });
  for (const e of sorted) {
    const frames = ENEMY_SPRITES[e.type];
    const frame = Math.floor(e.walkPhase) % 2;
    const info = drawBillboard(frames[frame], e.x, e.y, e.type === "brute" ? 0.98 : 0.82, 0);
    if (info && e.hp < e.maxHp) {
      const bw = Math.min(64, info.sprW * 0.7), bx = info.screenX - bw / 2, by = info.topY - 10;
      ctx.fillStyle = "rgba(0,0,0,.65)"; ctx.fillRect(bx - 1, by - 1, bw + 2, 7);
      ctx.fillStyle = "#ef4444"; ctx.fillRect(bx, by, bw * Math.max(0, e.hp / e.maxHp), 5);
    }
  }
  // particles as little projected dots
  for (const p of particles) {
    const relX = p.x - player.x, relY = p.y - player.y;
    const invDet = 1 / (planeX * dirY - dirX * planeY);
    const tX = invDet * (dirY * relX - dirX * relY);
    const tY = invDet * (-planeY * relX + planeX * relY);
    if (tY <= 0.15) continue;
    const sx = (W / 2) * (1 + tX / tY), sy = horizon + (tX * 0) + (H / tY) * 0.06;
    const ci = Math.floor(sx / step);
    if (ci < 0 || ci >= cols || tY >= zbuf[ci]) continue;
    const s = Math.max(2, 26 / tY);
    ctx.globalAlpha = Math.max(0, Math.min(1, p.life));
    ctx.fillStyle = p.color;
    ctx.fillRect(sx - s / 2, horizon - s / 2 + (sy - horizon) * 0.4, s, s);
    ctx.globalAlpha = 1;
  }

  if (state === "playing" || state === "paused") drawGunAndTracer(W, H);

  // soft vignette
  grad = ctx.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.42, W / 2, H / 2, Math.max(W, H) * 0.75);
  grad.addColorStop(0, "rgba(0,0,0,0)"); grad.addColorStop(1, "rgba(0,0,0,.42)");
  ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);

  drawMinimap();
}

function projectToScreen(wx, wy) {
  const dirX = Math.cos(player.dir), dirY = Math.sin(player.dir);
  const planeLen = Math.tan(FOV / 2);
  const planeX = -dirY * planeLen, planeY = dirX * planeLen;
  const relX = wx - player.x, relY = wy - player.y;
  const invDet = 1 / (planeX * dirY - dirX * planeY);
  const tX = invDet * (dirY * relX - dirX * relY);
  const tY = invDet * (-planeY * relX + planeX * relY);
  if (tY <= 0.12) return null;
  return { x: (viewW / 2) * (1 + tX / tY), y: viewH / 2, tY };
}

function drawGunAndTracer(W, H) {
  const kick = Math.max(0, 10 - (performance.now() - lastFireAt) / 14);
  const gx = W / 2 + 16, gy = H - 26 + kick * 0.6;
  // tracer first (behind gun)
  if (tracer && performance.now() < tracer.until) {
    const end = tracer.hit ? projectToScreen(tracer.x, tracer.y) : null;
    const ex = end ? end.x : W / 2, ey = end ? H / 2 : H / 2;
    ctx.strokeStyle = tracer.hit ? "rgba(253,224,71,.95)" : "rgba(165,243,252,.75)";
    ctx.lineWidth = 2; ctx.shadowColor = "#facc15"; ctx.shadowBlur = 8;
    ctx.beginPath(); ctx.moveTo(gx + 26, gy - 104); ctx.lineTo(ex, ey); ctx.stroke();
    ctx.shadowBlur = 0;
  }
  ctx.save();
  ctx.translate(gx, gy);
  // gun body (simple chunky shapes)
  ctx.fillStyle = "#111827"; ctx.beginPath(); ctx.roundRect(-16, -108, 34, 108, 6); ctx.fill();
  ctx.fillStyle = "#374151"; ctx.fillRect(-10, -104, 10, 96);
  ctx.fillStyle = "#1f2937"; ctx.fillRect(8, -118, 16, 34); // barrel shroud
  ctx.fillStyle = "#22d3ee"; ctx.fillRect(-13, -92, 4, 34); // glowing stripe
  ctx.fillStyle = "#0b1220"; ctx.fillRect(-6, -84, 20, 14); // sight block
  ctx.fillStyle = "#4b5563"; ctx.fillRect(10, -126, 8, 12); // barrel tip
  ctx.fillStyle = "#111827"; ctx.beginPath(); ctx.roundRect(-30, -34, 30, 36, 5); ctx.fill(); // grip/hand hint
  if (performance.now() < muzzleUntil) {
    ctx.fillStyle = "#fde047";
    ctx.beginPath();
    ctx.moveTo(14, -126); ctx.lineTo(30, -148); ctx.lineTo(20, -138); ctx.lineTo(38, -136);
    ctx.lineTo(22, -128); ctx.lineTo(30, -116); ctx.lineTo(14, -118); ctx.closePath(); ctx.fill();
    ctx.fillStyle = "rgba(251,191,36,.35)";
    ctx.beginPath(); ctx.arc(16, -130, 26, 0, 7); ctx.fill();
  }
  ctx.restore();
}

function drawMinimap() {
  const S = mm.width, cell = S / MAP_W;
  mmCtx.clearRect(0, 0, S, S);
  mmCtx.fillStyle = "rgba(2,10,18,1)"; mmCtx.fillRect(0, 0, S, S);
  for (let y = 0; y < MAP_H; y++) for (let x = 0; x < MAP_W; x++) {
    if (MAP[y][x] === "#") {
      mmCtx.fillStyle = ((x + y) % 2) ? "#155e75" : "#0f4a5e";
      mmCtx.fillRect(x * cell, y * cell, cell + 0.5, cell + 0.5);
    }
  }
  for (const p of pickups) {
    mmCtx.fillStyle = p.kind === "health" ? "#fb7185" : "#fde047";
    mmCtx.fillRect(p.x * cell - 3, p.y * cell - 3, 6, 6);
  }
  for (const e of enemies) {
    mmCtx.fillStyle = e.type === "brute" ? "#c084fc" : "#f87171";
    mmCtx.beginPath(); mmCtx.arc(e.x * cell, e.y * cell, e.type === "brute" ? 4.5 : 3.2, 0, 7); mmCtx.fill();
  }
  // player arrow
  mmCtx.save();
  mmCtx.translate(player.x * cell, player.y * cell);
  mmCtx.rotate(player.dir);
  mmCtx.fillStyle = "#fff";
  mmCtx.beginPath(); mmCtx.moveTo(7, 0); mmCtx.lineTo(-5, -4); mmCtx.lineTo(-5, 4); mmCtx.closePath(); mmCtx.fill();
  mmCtx.restore();
}

// ---------- screens / flow ----------
function show(id, on) { el(id).classList.toggle("hidden", !on); }
function startGame() {
  ensureAudio();
  resetPlayer(); update._nextWaveAt = 0;
  state = "playing";
  show("startScreen", false); show("gameOverScreen", false); show("pauseScreen", false);
  hud.classList.remove("hidden");
  mm.classList.add("on");
  startWave(1);
  updateHUD();
}
function pauseGame() {
  if (state !== "playing") return;
  state = "paused"; show("pauseScreen", true);
  if (document.pointerLockElement) document.exitPointerLock();
}
function resumeGame() {
  if (state !== "paused") return;
  state = "playing"; show("pauseScreen", false);
}
function gameOver() {
  state = "over";
  if (document.pointerLockElement) document.exitPointerLock();
  el("finalStats").textContent =
    "score " + player.score + "  ·  wave " + wave + "  ·  kills " + player.kills;
  show("gameOverScreen", true);
  sfx.over();
}

// ---------- input: keyboard ----------
window.addEventListener("keydown", e => {
  if (["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Space"].includes(e.code)) e.preventDefault();
  ensureAudio();
  if (e.code === "Space") { fireHeld = true; if (!e.repeat) tryFire(); return; }
  if (e.code === "KeyP" || e.code === "Escape") {
    if (state === "playing") pauseGame(); else if (state === "paused") resumeGame();
    if (e.code === "Escape" && state === "paused") { /* stay paused; resume via button/P */ }
    return;
  }
  if (e.code === "KeyM") { toggleMute(); return; }
  if (e.code === "Enter") {
    if (state === "menu" || state === "over") { startGame(); return; }
    if (state === "paused") { resumeGame(); return; }
  }
  keys.add(e.code);
});
window.addEventListener("keyup", e => {
  keys.delete(e.code);
  if (e.code === "Space") fireHeld = false;
});
window.addEventListener("blur", () => { keys.clear(); fireHeld = false; if (state === "playing") pauseGame(); });

// ---------- input: mouse (pointer lock look + click fire, keyboard fallback always works) ----------
let hadPointerLock = false;
canvas.addEventListener("mousedown", e => {
  ensureAudio();
  if (state !== "playing") return;
  fireHeld = true; tryFire();
  if (!document.pointerLockElement && e.pointerType !== "touch" && window.matchMedia("(pointer:fine)").matches) {
    const p = canvas.requestPointerLock && canvas.requestPointerLock();
    if (p && p.catch) p.catch(() => {});
  }
});
window.addEventListener("mouseup", () => { fireHeld = false; });
document.addEventListener("mousemove", e => {
  if (document.pointerLockElement === canvas && state === "playing") {
    player.dir += e.movementX * 0.0021;
  }
});
document.addEventListener("pointerlockchange", () => {
  const locked = document.pointerLockElement === canvas;
  if (locked) hadPointerLock = true;
  else if (hadPointerLock && state === "playing") pauseGame();
  hadPointerLock = locked;
});
canvas.addEventListener("contextmenu", e => e.preventDefault());

// ---------- input: touch (stick, drag-look, buttons) ----------
if (("ontouchstart" in window) || navigator.maxTouchPoints > 0 || window.matchMedia("(pointer:coarse)").matches) {
  document.body.classList.add("touch");
}
const joyBase = el("joyBase"), joyStick = el("joyStick");
let joyPointer = null, lookPointer = null, lookLastX = 0;
function joyUpdate(e) {
  const r = joyBase.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  let dx = e.clientX - cx, dy = e.clientY - cy;
  const d = Math.hypot(dx, dy), max = r.width / 2 - 6;
  if (d > max) { dx = dx / d * max; dy = dy / d * max; }
  joyStick.style.transform = "translate(" + dx + "px," + dy + "px)";
  joyVec.x = dx / max; joyVec.y = dy / max;
}
joyBase.addEventListener("pointerdown", e => { joyPointer = e.pointerId; joyBase.setPointerCapture(e.pointerId); joyUpdate(e); e.preventDefault(); });
joyBase.addEventListener("pointermove", e => { if (e.pointerId === joyPointer) joyUpdate(e); });
function joyEnd(e) { if (e.pointerId === joyPointer) { joyPointer = null; joyVec = { x: 0, y: 0 }; joyStick.style.transform = ""; } }
joyBase.addEventListener("pointerup", joyEnd); joyBase.addEventListener("pointercancel", joyEnd);

canvas.addEventListener("pointerdown", e => {
  if (e.pointerType !== "touch") return;
  lookPointer = e.pointerId; lookLastX = e.clientX;
});
canvas.addEventListener("pointermove", e => {
  if (e.pointerType === "touch" && e.pointerId === lookPointer && state === "playing") {
    player.dir += (e.clientX - lookLastX) * 0.008;
    lookLastX = e.clientX;
  }
});
function lookEnd(e) { if (e.pointerId === lookPointer) lookPointer = null; }
canvas.addEventListener("pointerup", lookEnd); canvas.addEventListener("pointercancel", lookEnd);

function holdButton(id, on, off) {
  const b = el(id);
  b.addEventListener("pointerdown", e => { e.preventDefault(); ensureAudio(); b.setPointerCapture && b.setPointerCapture(e.pointerId); on(); });
  b.addEventListener("pointerup", () => off && off());
  b.addEventListener("pointercancel", () => off && off());
  b.addEventListener("lostpointercapture", () => off && off());
}
holdButton("fireBtn", () => { fireHeld = true; tryFire(); }, () => { fireHeld = false; });
holdButton("turnLeftBtn", () => { touchTurn = -1; }, () => { touchTurn = 0; });
holdButton("turnRightBtn", () => { touchTurn = 1; }, () => { touchTurn = 0; });

// ---------- buttons ----------
function toggleMute() {
  muted = !muted;
  el("muteBtn").textContent = muted ? "SND OFF" : "SND ON";
  if (!muted) { ensureAudio(); sfx.pickup(); }
}
el("startBtn").addEventListener("click", startGame);
el("restartBtn").addEventListener("click", startGame);
el("restartBtn2").addEventListener("click", startGame);
el("resumeBtn").addEventListener("click", resumeGame);
el("pauseBtn").addEventListener("click", () => { if (state === "playing") pauseGame(); });
el("muteBtn").addEventListener("click", toggleMute);

// ---------- main loop ----------
let lastT = performance.now();
function loop(t) {
  const dt = Math.min(0.05, Math.max(0, (t - lastT) / 1000));
  lastT = t; nowMs = t;
  update(dt);
  render();
  if (state === "playing" || state === "paused") updateHUD();
  requestAnimationFrame(loop);
}
resize();
resetPlayer();
requestAnimationFrame(loop);

// small hook so the game can be exercised/inspected in a browser console or tests
window.VOIDSTRIKE = {
  get state() { return state; },
  get player() { return player; },
  get enemies() { return enemies; },
  get pickups() { return pickups; },
  get wave() { return wave; },
  get muted() { return muted; },
  start: startGame, restart: startGame, fire: tryFire,
  pause: pauseGame, resume: resumeGame, toggleMute,
  castRay, angleWrap, MAP, reachableCount: REACHABLE.length,
  hasLineOfSight, findPath
};
