"use strict";
/* Pipe Dash v3 — a full-screen, landscape-first endless runner.
   The world auto-runs; the ONLY control is jump — tap again mid-air for
   a double jump. Everything is big, spaced out and high-contrast.
   All art is drawn with canvas shapes — original, no assets. */

// ---------- Pure helpers (unit-tested in Node) ----------
const WORLD = { H: 420, GROUND_H: 64 };
WORLD.groundY = WORLD.H - WORLD.GROUND_H; // 356

function speedAt(distancePx) {
  return Math.min(300 + distancePx * 0.010, 720);
}
function meters(distancePx) { return Math.floor(distancePx / 40); }

function aabb(a, b, shrink) {
  const s = shrink || 0;
  return (
    a.x + s < b.x + b.w - s &&
    a.x + a.w - s > b.x + s &&
    a.y + s < b.y + b.h - s &&
    a.y + a.h - s > b.y + s
  );
}
// Wide, open spacing: gaps are generous so the run breathes.
function gapRange(speed) {
  return { min: Math.max(430, speed * 1.3), max: Math.max(680, speed * 2.1) };
}
function pickObstacle(r, distancePx) {
  if (distancePx > 6000 && r < 0.25) return "swooper";
  if (r < 0.62) return "pipe";
  return "spike";
}
function pipeHeight(r) { return 70 + Math.floor(r * 70); }

function clamp(v, lo, hi) { return Math.max(lo, Math.min(hi, v)); }
function lerp(a, b, t) { return a + (b - a) * t; }
function lerpColor(c1, c2, t) {
  return [
    Math.round(lerp(c1[0], c2[0], t)),
    Math.round(lerp(c1[1], c2[1], t)),
    Math.round(lerp(c1[2], c2[2], t)),
  ];
}
function rgb(c) { return `rgb(${c[0]},${c[1]},${c[2]})`; }

const SKY_PHASES = [
  { top: [93, 185, 245], bot: [191, 232, 255] },
  { top: [255, 157, 92], bot: [255, 217, 160] },
  { top: [58, 64, 140], bot: [176, 106, 179] },
  { top: [93, 185, 245], bot: [191, 232, 255] },
];
function skyAt(distancePx) {
  const cycle = 26000;
  const p = (distancePx % cycle) / cycle;
  const seg = p * 3;
  const i = Math.floor(seg);
  const f = seg - i;
  const a = SKY_PHASES[i], b = SKY_PHASES[i + 1];
  return { top: lerpColor(a.top, b.top, f), bot: lerpColor(a.bot, b.bot, f), phase: p };
}

// One-way surfaces: land only when falling and the feet cross the top.
function findSupport(feetPrev, feetNew, x, w, surfaces) {
  let best = null;
  for (const s of surfaces) {
    if (x + w <= s.x + 4 || x >= s.x + s.w - 4) continue;
    if (feetPrev <= s.y + 0.5 && feetNew >= s.y) {
      if (best === null || s.y < best) best = s.y;
    }
  }
  return best;
}
// Question-block bump: rising head crosses a block's underside.
function findBump(headPrev, headNew, x, w, blocks) {
  for (const b of blocks) {
    if (b.used) continue;
    if (x + w <= b.x + 3 || x >= b.x + b.w - 3) continue;
    const bottom = b.y + b.h;
    if (headPrev >= bottom - 0.5 && headNew <= bottom) return b;
  }
  return null;
}

if (typeof module !== "undefined" && module.exports) {
  module.exports = {
    WORLD, speedAt, meters, aabb, gapRange, pickObstacle, pipeHeight,
    clamp, lerp, lerpColor, skyAt, findSupport, findBump,
  };
}
if (typeof document === "undefined") {
  // Node test environment: helpers only, no game boot.
} else {

// ---------- Setup ----------
const canvas = document.getElementById("game");
const ctx2d = canvas.getContext("2d");
const stageEl = document.getElementById("stageInner");
const scoreEl = document.getElementById("score");
const coinsEl = document.getElementById("coins");
const bestEl = document.getElementById("best");
const fxEl = document.getElementById("fx");

const BEST_KEY = "pd-best";
const MUTE_KEY = "pd-mute";
let best = 0;
try { best = Number(localStorage.getItem(BEST_KEY)) || 0; } catch (e) {}
let muted = false;
try { muted = localStorage.getItem(MUTE_KEY) === "1"; } catch (e) {}

const view = { w: 960, scale: 1, cssW: 960, cssH: 420, offsetY: 0 };
function resize() {
  const rect = stageEl.getBoundingClientRect();
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  view.cssW = Math.max(300, rect.width);
  view.cssH = Math.max(220, rect.height);
  canvas.width = Math.round(view.cssW * dpr);
  canvas.height = Math.round(view.cssH * dpr);
  // Fit the whole minimum view width (620 units) on screen even in
  // portrait: scale down to the width and let the extra height be sky,
  // instead of centring text/spawns off the right edge.
  view.scale = Math.min(view.cssH / WORLD.H, view.cssW / 620);
  view.w = clamp(view.cssW / view.scale, 620, 1500);
  view.offsetY = Math.max(0, view.cssH / view.scale - WORLD.H);
  canvas.dataset.dpr = dpr;
}
new ResizeObserver(resize).observe(stageEl);
window.addEventListener("resize", resize);

// ---------- Sound ----------
let AC = null;
function beep(freqA, freqB, dur, type, vol, delay) {
  if (muted) return;
  try {
    if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)();
    if (AC.state === "suspended") AC.resume();
    const t = AC.currentTime + (delay || 0);
    const o = AC.createOscillator();
    const g = AC.createGain();
    o.type = type || "square";
    o.frequency.setValueAtTime(freqA, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(30, freqB), t + dur);
    g.gain.setValueAtTime(vol || 0.06, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(AC.destination);
    o.start(t); o.stop(t + dur + 0.02);
  } catch (e) {}
}
function noiseBurst(dur, vol) {
  if (muted) return;
  try {
    if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)();
    const t = AC.currentTime;
    const len = Math.floor(AC.sampleRate * dur);
    const buf = AC.createBuffer(1, len, AC.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
    const src = AC.createBufferSource();
    src.buffer = buf;
    const g = AC.createGain();
    g.gain.value = vol || 0.12;
    src.connect(g); g.connect(AC.destination);
    src.start(t);
  } catch (e) {}
}
const sfx = {
  jump() { beep(280, 640, 0.14, "square", 0.05); },
  djump() { beep(420, 940, 0.16, "square", 0.055); },
  coin() { beep(950, 950, 0.06, "sine", 0.07); beep(1420, 1420, 0.1, "sine", 0.07, 0.055); },
  die() { beep(220, 38, 0.35, "sawtooth", 0.08); },
  boing() { beep(180, 900, 0.22, "square", 0.06); },
  power() { beep(520, 520, 0.07, "square", 0.06); beep(780, 780, 0.07, "square", 0.06, 0.07); beep(1180, 1180, 0.12, "square", 0.06, 0.14); },
  smash() { noiseBurst(0.16, 0.14); },
  shieldPop() { beep(700, 180, 0.2, "sine", 0.09); },
  bump() { beep(200, 120, 0.08, "square", 0.07); },
};

// ---------- Game state ----------
const GRAV = 2650;
const JUMP_V = -1050;   // ~208 units of rise
const DJUMP_V = -990;   // second jump, nearly as strong
const SPRING_V = -1560;
const STAND_H = 64;
const player = {
  x: 110, y: 0, w: 48, h: STAND_H, vy: 0,
  grounded: true, jumpsUsed: 0, squash: 0, flipT: 0,
};
player.y = WORLD.groundY - STAND_H;

// Forgiving controls: a press slightly before landing still jumps
// (buffer), and a press just after leaving a ledge still jumps (coyote).
let bufferT = 0;
let coyoteT = 0;

let state = "ready"; // ready | run | over
let dist = 0;
let coinCount = 0;
let smashCount = 0;
let obstacles = [];
let coins = [];
let platforms = [];
let blocks = [];
let springs = [];
let pads = [];
let pickups = [];
let particles = [];
let dust = [];
let spawnIn = 500;
let runTime = 0;
let shake = 0;

let shield = false;
let starT = 0;
let magnetT = 0;
let boostT = 0;
let invulnT = 0;

function reset() {
  dist = 0; coinCount = 0; smashCount = 0; runTime = 0;
  obstacles = []; coins = []; platforms = []; blocks = [];
  springs = []; pads = []; pickups = []; particles = []; dust = [];
  spawnIn = 800;
  player.x = 110; player.y = WORLD.groundY - STAND_H;
  player.vy = 0; player.jumpsUsed = 0; player.flipT = 0;
  bufferT = 0; coyoteT = 0;
  shield = false; starT = 0; magnetT = 0; boostT = 0; invulnT = 0;
  shake = 0;
}

function score() { return meters(dist) + coinCount * 10 + smashCount * 5; }
function scrollSpeed() {
  return speedAt(dist) * (boostT > 0 ? 1.55 : 1);
}

// No timeouts: keep the phone screen awake while a run is live.
let wakeLock = null;
async function keepAwake() {
  try {
    if (navigator.wakeLock && !wakeLock) {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => { wakeLock = null; });
    }
  } catch (e) { /* not supported here; game continues */ }
}
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible" && state === "run") keepAwake();
});

function tryJump() {
  if (player.grounded || coyoteT > 0) {
    player.vy = JUMP_V;
    player.grounded = false;
    player.jumpsUsed = 1;
    coyoteT = 0;
    sfx.jump();
    return true;
  }
  if (player.jumpsUsed < 2) {
    player.vy = DJUMP_V;
    player.jumpsUsed = 2;
    player.flipT = 0.38; // little somersault
    sfx.djump();
    burst(player.x + 24, player.y + STAND_H, "#ffffff", 6, 160);
    return true;
  }
  return false;
}
function jump() {
  if (state === "ready") { state = "run"; keepAwake(); return; }
  if (state === "over") { reset(); state = "run"; keepAwake(); return; }
  bufferT = 0.12; // consumed in update(); fires instantly if a jump is available
  tryJump();
  if (player.jumpsUsed > 0) bufferT = 0;
}
function jumpRelease() {
  if (state === "run" && player.vy < -360) player.vy = -360;
}

// ---------- Spawning (segment-based, wide spacing) ----------
function addCoin(x, y) { coins.push({ x, y, r: 12, taken: false }); }

function spawnSegment() {
  const startX = view.w + 70;
  const r = Math.random();
  const speed = scrollSpeed();
  let width = 0;

  if (r < 0.27) {
    // Ground obstacle: pipe or spike (swoopers join later, flying overhead).
    const kind = pickObstacle(Math.random(), dist);
    if (kind === "pipe") {
      const h = pipeHeight(Math.random());
      obstacles.push({ kind, x: startX, y: WORLD.groundY - h, w: 64, h });
      width = 64;
    } else if (kind === "spike") {
      obstacles.push({ kind, x: startX, y: WORLD.groundY - 34, w: 44, h: 34, phase: Math.random() * 6 });
      width = 44;
    } else {
      obstacles.push({ kind, x: startX, y: WORLD.groundY - 104, w: 48, h: 26, phase: Math.random() * 6 });
      width = 48;
    }
  } else if (r < 0.56) {
    // Platform run: 1-3 big brick platforms with coins, sometimes a
    // question block above one and a spring + tall pipe after.
    const n = 1 + Math.floor(Math.random() * 3);
    let px = startX;
    let top = WORLD.groundY - (104 + Math.random() * 40);
    for (let i = 0; i < n; i++) {
      const w = 140 + Math.random() * 120;
      platforms.push({ x: px, y: top, w, h: 18 });
      const nCoins = Math.floor(w / 40);
      for (let c = 0; c < nCoins; c++) addCoin(px + 24 + c * 40, top - 26);
      if (Math.random() < 0.45) {
        blocks.push({ x: px + w / 2 - 18, y: top - 124, w: 36, h: 36, used: false, bounce: 0 });
      }
      px += w + 60 + Math.random() * 60;
      top = clamp(top + (Math.random() * 110 - 55), WORLD.groundY - 210, WORLD.groundY - 96);
    }
    width = px - startX;
    if (Math.random() < 0.55) {
      springs.push({ x: startX + 30, y: WORLD.groundY - 16, w: 36, h: 16, press: 0 });
      const h = 122 + Math.random() * 16;
      obstacles.push({ kind: "pipe", x: startX + 310, y: WORLD.groundY - h, w: 64, h });
      width = Math.max(width, 400);
    }
  } else if (r < 0.68) {
    // Coin arc or line.
    const n = 5 + Math.floor(Math.random() * 3);
    const arc = Math.random() < 0.55;
    const baseY = WORLD.groundY - (arc ? 124 : 58);
    for (let i = 0; i < n; i++) {
      const lift = arc ? Math.sin((i / (n - 1)) * Math.PI) * 44 : 0;
      addCoin(startX + i * 36, baseY - lift);
    }
    width = n * 36;
  } else if (r < 0.80 && dist > 5000) {
    // Swooper pair, flying overhead — they punish jumping, not running.
    for (let i = 0; i < 2; i++) {
      obstacles.push({ kind: "swooper", x: startX + i * 210, y: WORLD.groundY - 104, w: 48, h: 26, phase: Math.random() * 6 });
    }
    width = 260;
  } else if (r < 0.90) {
    // A booster pickup, floating at jump height.
    const kinds = ["shield", "star", "magnet"];
    const kind = kinds[Math.floor(Math.random() * kinds.length)];
    pickups.push({ kind, x: startX, y: WORLD.groundY - 132, w: 36, h: 36, phase: Math.random() * 6 });
    width = 44;
  } else {
    // Boost pad with a coin trail behind it.
    pads.push({ x: startX, y: WORLD.groundY - 8, w: 70, h: 8 });
    for (let i = 0; i < 5; i++) addCoin(startX + 120 + i * 36, WORLD.groundY - 58);
    width = 340;
  }
  const g = gapRange(speed);
  spawnIn = width + g.min + Math.random() * (g.max - g.min);
}

// ---------- Particles ----------
function burst(x, y, color, n, power) {
  for (let i = 0; i < n; i++) {
    particles.push({
      x, y,
      vx: (Math.random() - 0.5) * (power || 260),
      vy: -Math.random() * (power || 260) * 0.9,
      life: 0.45 + Math.random() * 0.35,
      color, size: 2.5 + Math.random() * 3.5,
    });
  }
}

// ---------- Update ----------
function update(dt) {
  if (state !== "run") return;
  runTime += dt;
  const speed = scrollSpeed();
  dist += speed * dt;

  if (starT > 0) starT -= dt;
  if (magnetT > 0) magnetT -= dt;
  if (boostT > 0) boostT -= dt;
  if (invulnT > 0) invulnT -= dt;
  if (player.flipT > 0) player.flipT -= dt;

  // Coyote time + buffered jump
  if (player.grounded) coyoteT = 0.09;
  else if (coyoteT > 0) coyoteT -= dt;
  if (bufferT > 0) {
    bufferT -= dt;
    if (tryJump()) bufferT = 0;
  }

  // Vertical physics with one-way surfaces
  const prevY = player.y;
  const feetPrev = prevY + STAND_H;
  player.vy += GRAV * dt;
  let newY = prevY + player.vy * dt;
  const feetNew = newY + STAND_H;
  const surfaces = platforms.concat(blocks);
  let support = null;
  if (player.vy >= 0) support = findSupport(feetPrev, feetNew, player.x + 4, player.w - 8, surfaces);
  const wasAirborne = !player.grounded;
  if (player.vy >= 0 && support !== null) {
    newY = support - STAND_H;
    player.vy = 0;
    player.grounded = true;
  } else if (feetNew >= WORLD.groundY) {
    newY = WORLD.groundY - STAND_H;
    player.vy = 0;
    player.grounded = true;
  } else {
    player.grounded = false;
  }
  if (player.grounded) {
    player.jumpsUsed = 0;
    if (wasAirborne) {
      player.squash = 0.13;
      for (let i = 0; i < 4; i++) dust.push({ x: player.x + 10 + Math.random() * 28, y: WORLD.groundY - 2, life: 0.3 });
    }
  }
  // Question-block bump while rising
  if (player.vy < 0) {
    const hit = findBump(prevY, newY, player.x + 5, player.w - 10, blocks);
    if (hit) {
      hit.used = true;
      hit.bounce = 0.22;
      newY = hit.y + hit.h + 1;
      player.vy = 60;
      coinCount++;
      sfx.bump(); sfx.coin();
      burst(hit.x + 18, hit.y - 6, "#ffd43b", 8, 200);
    }
  }
  player.y = newY;
  if (player.squash > 0) player.squash -= dt;

  // Springs
  for (const s of springs) {
    if (s.press > 0) s.press -= dt;
    const feet = player.y + STAND_H;
    if (
      player.vy >= 0 &&
      feet >= s.y - 2 && feet <= s.y + 14 &&
      player.x + player.w > s.x + 3 && player.x < s.x + s.w - 3
    ) {
      player.vy = SPRING_V;
      player.grounded = false;
      player.jumpsUsed = 1; // a spring launch still leaves the double jump
      s.press = 0.25;
      sfx.boing();
    }
  }

  // Boost pads
  for (const p of pads) {
    if (player.grounded && player.y + STAND_H >= WORLD.groundY - 1 &&
        player.x + player.w > p.x && player.x < p.x + p.w && boostT <= 0) {
      boostT = 1.25;
      sfx.power();
      burst(player.x + 10, player.y + 44, "#4dabf7", 10, 300);
    }
  }

  // Spawning
  spawnIn -= speed * dt;
  if (spawnIn <= 0) spawnSegment();

  // Move the world
  const move = (arr) => { for (const o of arr) o.x -= speed * dt; };
  move(obstacles); move(platforms); move(blocks); move(springs); move(pads); move(pickups);
  for (const o of obstacles) {
    if (o.kind === "spike") o.x -= 26 * dt;
    if (o.kind === "swooper") o.y = WORLD.groundY - 104 + Math.sin(runTime * 7 + o.phase) * 5;
  }
  for (const b of blocks) if (b.bounce > 0) b.bounce -= dt;
  const off = (o) => o.x + (o.w || 30) > -90;
  obstacles = obstacles.filter(off);
  platforms = platforms.filter(off);
  blocks = blocks.filter(off);
  springs = springs.filter(off);
  pads = pads.filter(off);
  pickups = pickups.filter(off);

  // Obstacle collisions
  const pbox = { x: player.x, y: player.y, w: player.w, h: STAND_H };
  for (let i = obstacles.length - 1; i >= 0; i--) {
    const o = obstacles[i];
    if (!aabb(pbox, o, o.kind === "pipe" ? 5 : 7)) continue;
    if (starT > 0) {
      burst(o.x + o.w / 2, o.y + o.h / 2, "#ffd43b", 14, 340);
      obstacles.splice(i, 1);
      smashCount++;
      sfx.smash();
      continue;
    }
    if (shield) {
      shield = false;
      invulnT = 1.6;
      burst(o.x + o.w / 2, o.y + o.h / 2, "#7ee2ff", 14, 320);
      obstacles.splice(i, 1);
      sfx.shieldPop();
      continue;
    }
    if (invulnT > 0) continue;
    return gameOver();
  }

  // Pickups
  for (let i = pickups.length - 1; i >= 0; i--) {
    const p = pickups[i];
    const bob = Math.sin(runTime * 3 + p.phase) * 5;
    const box = { x: p.x, y: p.y + bob, w: p.w, h: p.h };
    if (aabb(pbox, box, 2)) {
      if (p.kind === "shield") shield = true;
      if (p.kind === "star") starT = 6;
      if (p.kind === "magnet") magnetT = 8;
      sfx.power();
      burst(p.x + 18, p.y + 18, "#ffffff", 10, 220);
      pickups.splice(i, 1);
    }
  }

  // Coins (magnet pulls nearby ones in)
  for (const c of coins) {
    c.x -= speed * dt;
    if (magnetT > 0 && !c.taken) {
      const px = player.x + player.w / 2, py = player.y + 32;
      const dx = px - c.x, dy = py - c.y;
      const d2 = dx * dx + dy * dy;
      if (d2 < 170 * 170) {
        const d = Math.sqrt(d2) || 1;
        const pull = 640 * dt;
        c.x += (dx / d) * pull;
        c.y += (dy / d) * pull;
      }
    }
    if (!c.taken) {
      const box = { x: c.x - c.r, y: c.y - c.r, w: c.r * 2, h: c.r * 2 };
      if (aabb(pbox, box, 2)) {
        c.taken = true;
        coinCount++;
        sfx.coin();
        burst(c.x, c.y, "#ffd43b", 5, 160);
      }
    }
  }
  coins = coins.filter((c) => !c.taken && c.x > -40);

  // Particles & dust
  for (const p of particles) {
    p.x -= speed * 0.35 * dt;
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.vy += 900 * dt;
    p.life -= dt;
  }
  particles = particles.filter((p) => p.life > 0);
  if (starT > 0 && Math.random() < dt * 22) {
    particles.push({
      x: player.x + Math.random() * player.w, y: player.y + Math.random() * STAND_H,
      vx: -120, vy: 0, life: 0.4, color: "#ffe066", size: 3,
    });
  }
  if (player.grounded && Math.random() < dt * 8) {
    dust.push({ x: player.x + 4, y: WORLD.groundY - 3, life: 0.32 });
  }
  for (const d of dust) { d.x -= speed * 0.55 * dt; d.life -= dt; }
  dust = dust.filter((d) => d.life > 0);

  if (shake > 0) shake = Math.max(0, shake - dt * 2.4);
  syncHud();
}

function gameOver() {
  state = "over";
  shake = 1;
  sfx.die();
  burst(player.x + 24, player.y + 30, "#e33e2b", 16, 320);
  const s = score();
  if (s > best) {
    best = s;
    try { localStorage.setItem(BEST_KEY, String(best)); } catch (e) {}
  }
  syncHud();
}

function syncHud() {
  scoreEl.textContent = score();
  coinsEl.textContent = coinCount;
  bestEl.textContent = best;
  const fx = [];
  if (shield) fx.push("🫧 Shield ready");
  if (starT > 0) fx.push("⭐ Star " + Math.ceil(starT) + "s");
  if (magnetT > 0) fx.push("🧲 Magnet " + Math.ceil(magnetT) + "s");
  if (boostT > 0) fx.push("💨 Boost!");
  fxEl.textContent = fx.join("  ·  ");
}

// ---------- Drawing ----------
function drawPlayer(t) {
  const feetY = player.y + STAND_H;
  const airborne = !player.grounded;
  const running = state === "run" && player.grounded;
  const phase = t * 17;
  const legA = running ? Math.sin(phase) * 8 : 0;
  const armA = running ? Math.sin(phase) * 6 : 0;
  const cx = player.x + player.w / 2;

  ctx2d.save();
  if (invulnT > 0 && Math.sin(t * 30) > 0) ctx2d.globalAlpha = 0.35;
  // Double-jump somersault around the player's centre.
  if (player.flipT > 0) {
    ctx2d.translate(cx, feetY - 32);
    ctx2d.rotate(-(1 - player.flipT / 0.38) * Math.PI * 2);
    ctx2d.translate(-cx, -(feetY - 32));
  }
  // The sprite is drawn in a 40x56 space, scaled up to the 48x64 box,
  // with squash & stretch anchored at the feet.
  let syRaw = 1;
  if (player.squash > 0) syRaw = 0.84;
  else if (airborne && player.vy < -420) syRaw = 1.1;
  else if (airborne && player.vy > 620) syRaw = 0.94;
  const SPR = 1.16;
  ctx2d.translate(cx, feetY);
  ctx2d.scale(SPR * clamp(2 - syRaw, 0.86, 1.14), SPR * syRaw);
  ctx2d.translate(-20, -56);

  const top = 0;

  // Scarf (yellow, flowing behind)
  ctx2d.fillStyle = "#ffc93c";
  const wave = Math.sin(t * 9) * 3;
  ctx2d.beginPath();
  ctx2d.moveTo(8, top + 20);
  ctx2d.quadraticCurveTo(-8 - (airborne ? 4 : 0), top + 24 + wave, -13, top + 30 + wave);
  ctx2d.quadraticCurveTo(-4, top + 30, 6, top + 28);
  ctx2d.fill();

  // Legs + shoes
  const legLift1 = airborne ? 5 : Math.max(0, legA);
  const legLift2 = airborne ? 1 : Math.max(0, -legA);
  ctx2d.fillStyle = "#2743c7";
  ctx2d.fillRect(8, 42 - legLift1 * 0.4, 9, 12 - legLift1 * 0.4);
  ctx2d.fillRect(23, 42 - legLift2 * 0.4, 9, 12 - legLift2 * 0.4);
  ctx2d.fillStyle = "#6b3a1e";
  ctx2d.fillRect(6, 52 - legLift1, 14, 5);
  ctx2d.fillRect(21, 52 - legLift2, 14, 5);

  // Torso: blue overalls with straps + gold buttons, red shirt
  ctx2d.fillStyle = "#2743c7";
  ctx2d.fillRect(7, top + 22, 26, 22);
  ctx2d.fillRect(10, top + 13, 5, 10);
  ctx2d.fillRect(25, top + 13, 5, 10);
  ctx2d.fillStyle = "#ffd43b";
  ctx2d.fillRect(13.5, top + 24, 3.5, 3.5);
  ctx2d.fillRect(23, top + 24, 3.5, 3.5);
  // Arms
  ctx2d.fillStyle = "#e33e2b";
  const armY = airborne ? top + 6 : top + 15;
  ctx2d.fillRect(0, armY + (airborne ? 0 : armA * 0.5), 7, 13);
  ctx2d.fillRect(33, armY + (airborne ? 0 : -armA * 0.5), 7, 13);
  ctx2d.fillStyle = "#f2b183";
  ctx2d.fillRect(1, armY + 12 + (airborne ? 0 : armA * 0.5), 5, 5);
  ctx2d.fillRect(34, armY + 12 + (airborne ? 0 : -armA * 0.5), 5, 5);

  // Head
  const headY = top + 1;
  ctx2d.fillStyle = "#f2b183";
  ctx2d.fillRect(9, headY, 23, 15);
  ctx2d.fillStyle = "#7a4a21";
  ctx2d.fillRect(9, headY + 4, 5, 11);
  ctx2d.fillStyle = "#e33e2b";
  ctx2d.fillRect(7, headY - 4, 27, 8);
  ctx2d.fillRect(24, headY + 2, 14, 4);
  ctx2d.fillStyle = "#ffffff";
  ctx2d.fillRect(18, headY - 6, 5, 4);
  ctx2d.fillStyle = "#20202c";
  ctx2d.fillRect(27, headY + 6, 3.5, 5);
  ctx2d.fillRect(24, headY + 13, 7, 2);
  ctx2d.restore();

  // Shield bubble
  if (shield) {
    ctx2d.save();
    ctx2d.strokeStyle = "rgba(126,226,255,.9)";
    ctx2d.fillStyle = "rgba(126,226,255,.13)";
    ctx2d.lineWidth = 2.5;
    ctx2d.beginPath();
    ctx2d.arc(cx, feetY - 32, 42 + Math.sin(t * 5) * 1.6, 0, Math.PI * 2);
    ctx2d.fill(); ctx2d.stroke();
    ctx2d.fillStyle = "rgba(255,255,255,.5)";
    ctx2d.beginPath();
    ctx2d.ellipse(player.x + 14, feetY - 56, 8, 4.5, -0.6, 0, Math.PI * 2);
    ctx2d.fill();
    ctx2d.restore();
  }
  // Star glow
  if (starT > 0) {
    ctx2d.save();
    ctx2d.strokeStyle = "rgba(255,212,59,.75)";
    ctx2d.lineWidth = 3;
    ctx2d.beginPath();
    ctx2d.arc(cx, feetY - 32, 39 + Math.sin(t * 10) * 2.5, 0, Math.PI * 2);
    ctx2d.stroke();
    ctx2d.restore();
  }
}

function drawPipe(o) {
  ctx2d.save();
  ctx2d.translate(o.x, o.y);
  const grad = ctx2d.createLinearGradient(0, 0, o.w, 0);
  grad.addColorStop(0, "#1f9d43");
  grad.addColorStop(0.25, "#3ecf62");
  grad.addColorStop(0.6, "#2cb350");
  grad.addColorStop(1, "#177a31");
  ctx2d.fillStyle = grad;
  ctx2d.fillRect(4, 14, o.w - 8, o.h - 14);
  ctx2d.fillRect(0, 0, o.w, 18);
  ctx2d.strokeStyle = "#0d5521";
  ctx2d.lineWidth = 2;
  ctx2d.strokeRect(4, 14, o.w - 8, o.h - 14);
  ctx2d.strokeRect(0, 0, o.w, 18);
  ctx2d.restore();
}

function drawSpike(o, t) {
  ctx2d.save();
  ctx2d.translate(o.x, o.y);
  const bob = Math.sin(t * 10 + o.phase) * 1.5;
  ctx2d.fillStyle = "#20202c";
  ctx2d.fillRect(4, o.h - 5, 10, 5);
  ctx2d.fillRect(o.w - 14, o.h - 5, 10, 5);
  ctx2d.fillStyle = "#1f9d43";
  ctx2d.beginPath();
  ctx2d.arc(o.w / 2, o.h - 4 + bob, o.w / 2 - 2, Math.PI, 0);
  ctx2d.fill();
  ctx2d.fillStyle = "#e8f7e8";
  for (let i = 0; i < 4; i++) {
    const sx = 6 + i * 10;
    ctx2d.beginPath();
    ctx2d.moveTo(sx, o.h - 18 + bob);
    ctx2d.lineTo(sx + 4.5, o.h - 31 + bob);
    ctx2d.lineTo(sx + 9, o.h - 18 + bob);
    ctx2d.fill();
  }
  ctx2d.fillStyle = "#20202c";
  ctx2d.fillRect(7, o.h - 16 + bob, 4.5, 4.5);
  ctx2d.restore();
}

function drawSwooper(o, t) {
  ctx2d.save();
  ctx2d.translate(o.x, o.y);
  const flap = Math.sin(t * 22 + o.phase) * 6;
  ctx2d.fillStyle = "#7a4fd0";
  ctx2d.beginPath();
  ctx2d.moveTo(6, 8);
  ctx2d.lineTo(-8, 2 - flap);
  ctx2d.lineTo(10, 16);
  ctx2d.fill();
  ctx2d.fillStyle = "#9a6ff0";
  ctx2d.beginPath();
  ctx2d.ellipse(o.w / 2, o.h / 2, o.w / 2, o.h / 2, 0, 0, Math.PI * 2);
  ctx2d.fill();
  ctx2d.fillStyle = "#ffd43b";
  ctx2d.beginPath();
  ctx2d.moveTo(2, o.h / 2 - 2);
  ctx2d.lineTo(-7, o.h / 2 + 2);
  ctx2d.lineTo(2, o.h / 2 + 5);
  ctx2d.fill();
  ctx2d.fillStyle = "#20202c";
  ctx2d.fillRect(10, o.h / 2 - 5, 4, 4);
  ctx2d.restore();
}

function drawPlatform(p) {
  ctx2d.save();
  ctx2d.translate(p.x, p.y);
  ctx2d.fillStyle = "#c85f26";
  ctx2d.fillRect(0, 0, p.w, p.h);
  ctx2d.fillStyle = "#37b24d";
  ctx2d.fillRect(0, 0, p.w, 6);
  ctx2d.strokeStyle = "#9c4517";
  ctx2d.lineWidth = 1.6;
  ctx2d.strokeRect(0, 0, p.w, p.h);
  ctx2d.beginPath();
  for (let x = 26; x < p.w - 4; x += 30) {
    ctx2d.moveTo(x, 6);
    ctx2d.lineTo(x, p.h);
  }
  ctx2d.stroke();
  ctx2d.restore();
}

function drawBlock(b, t) {
  ctx2d.save();
  const bounceOff = b.bounce > 0 ? -Math.sin((b.bounce / 0.22) * Math.PI) * 7 : 0;
  ctx2d.translate(b.x, b.y + bounceOff);
  if (b.used) {
    ctx2d.fillStyle = "#a9743f";
    ctx2d.fillRect(0, 0, b.w, b.h);
    ctx2d.strokeStyle = "#7c5227";
  } else {
    ctx2d.fillStyle = "#f5a400";
    ctx2d.fillRect(0, 0, b.w, b.h);
    ctx2d.strokeStyle = "#b97a00";
  }
  ctx2d.lineWidth = 2;
  ctx2d.strokeRect(0, 0, b.w, b.h);
  ctx2d.fillStyle = b.used ? "#7c5227" : "#fff3d6";
  for (const [bx, by] of [[4, 4], [b.w - 4, 4], [4, b.h - 4], [b.w - 4, b.h - 4]]) {
    ctx2d.beginPath(); ctx2d.arc(bx, by, 2, 0, Math.PI * 2); ctx2d.fill();
  }
  if (!b.used) {
    ctx2d.fillStyle = "#ffffff";
    ctx2d.font = "800 24px -apple-system, 'Segoe UI', Roboto, sans-serif";
    ctx2d.textAlign = "center";
    ctx2d.fillText("?", b.w / 2, b.h / 2 + 9);
    ctx2d.textAlign = "left";
  }
  ctx2d.restore();
}

function drawSpring(s) {
  ctx2d.save();
  ctx2d.translate(s.x, s.y);
  const press = s.press > 0 ? 0.45 : 1;
  ctx2d.fillStyle = "#8a8f98";
  ctx2d.fillRect(0, s.h - 4, s.w, 4);
  ctx2d.strokeStyle = "#c0c6cf";
  ctx2d.lineWidth = 2.5;
  ctx2d.beginPath();
  const coils = 3, ch = (s.h - 8) * press;
  for (let i = 0; i <= coils * 2; i++) {
    const px = i % 2 === 0 ? 5 : s.w - 5;
    const py = s.h - 4 - (ch * i) / (coils * 2);
    if (i === 0) ctx2d.moveTo(px, py); else ctx2d.lineTo(px, py);
  }
  ctx2d.stroke();
  ctx2d.fillStyle = "#e33e2b";
  ctx2d.fillRect(0, s.h - 8 - ch, s.w, 5);
  ctx2d.restore();
}

function drawPad(p, t) {
  ctx2d.save();
  ctx2d.translate(p.x, p.y);
  ctx2d.fillStyle = "#1864c8";
  ctx2d.fillRect(0, 0, p.w, p.h + 4);
  ctx2d.fillStyle = "#7cc0ff";
  const off = (t * 60) % 22;
  for (let x = -22 + off; x < p.w; x += 22) {
    ctx2d.beginPath();
    ctx2d.moveTo(x, 7);
    ctx2d.lineTo(x + 8, 1.5);
    ctx2d.lineTo(x + 8, 12.5);
    ctx2d.fill();
  }
  ctx2d.restore();
}

function drawPickup(p, t) {
  const bob = Math.sin(t * 3 + p.phase) * 5;
  ctx2d.save();
  ctx2d.translate(p.x + p.w / 2, p.y + p.h / 2 + bob);
  ctx2d.fillStyle = "rgba(10,25,50,.35)";
  ctx2d.beginPath(); ctx2d.arc(0, 0, 22, 0, Math.PI * 2); ctx2d.fill();
  ctx2d.strokeStyle = "rgba(255,255,255,.65)";
  ctx2d.lineWidth = 2;
  ctx2d.beginPath(); ctx2d.arc(0, 0, 22, 0, Math.PI * 2); ctx2d.stroke();
  if (p.kind === "star") {
    ctx2d.fillStyle = "#ffd43b";
    ctx2d.strokeStyle = "#d9a400";
    ctx2d.beginPath();
    for (let i = 0; i < 10; i++) {
      const r = i % 2 === 0 ? 15 : 6.5;
      const a = -Math.PI / 2 + (i * Math.PI) / 5;
      const px = Math.cos(a) * r, py = Math.sin(a) * r;
      if (i === 0) ctx2d.moveTo(px, py); else ctx2d.lineTo(px, py);
    }
    ctx2d.closePath(); ctx2d.fill(); ctx2d.stroke();
  } else if (p.kind === "shield") {
    ctx2d.strokeStyle = "#7ee2ff";
    ctx2d.fillStyle = "rgba(126,226,255,.25)";
    ctx2d.lineWidth = 3;
    ctx2d.beginPath(); ctx2d.arc(0, 0, 13, 0, Math.PI * 2); ctx2d.fill(); ctx2d.stroke();
    ctx2d.fillStyle = "rgba(255,255,255,.7)";
    ctx2d.beginPath(); ctx2d.ellipse(-4, -5, 4.5, 2.6, -0.6, 0, Math.PI * 2); ctx2d.fill();
  } else {
    ctx2d.strokeStyle = "#e33e2b";
    ctx2d.lineWidth = 7;
    ctx2d.beginPath(); ctx2d.arc(0, -1, 9, Math.PI * 0.95, Math.PI * 2.05); ctx2d.stroke();
    ctx2d.fillStyle = "#e33e2b";
    ctx2d.fillRect(-12.5, -1, 7, 11);
    ctx2d.fillRect(5.5, -1, 7, 11);
    ctx2d.fillStyle = "#e8eefc";
    ctx2d.fillRect(-12.5, 6, 7, 4);
    ctx2d.fillRect(5.5, 6, 7, 4);
  }
  ctx2d.restore();
}

function drawCoin(c, t) {
  const squish = Math.abs(Math.sin(t * 4 + c.x * 0.02));
  ctx2d.save();
  ctx2d.translate(c.x, c.y);
  ctx2d.scale(0.35 + 0.65 * squish, 1);
  ctx2d.fillStyle = "#ffd43b";
  ctx2d.beginPath(); ctx2d.arc(0, 0, c.r, 0, Math.PI * 2); ctx2d.fill();
  ctx2d.strokeStyle = "#d9a400"; ctx2d.lineWidth = 2;
  ctx2d.beginPath(); ctx2d.arc(0, 0, c.r - 3.5, 0, Math.PI * 2); ctx2d.stroke();
  ctx2d.restore();
}

function drawCastle(x, baseY, dark) {
  ctx2d.save();
  ctx2d.translate(x, baseY);
  ctx2d.fillStyle = dark;
  ctx2d.fillRect(0, -64, 110, 64);
  ctx2d.fillRect(-16, -44, 26, 44);
  ctx2d.fillRect(100, -44, 26, 44);
  ctx2d.fillRect(38, -88, 34, 88);
  for (let i = 0; i < 4; i++) ctx2d.fillRect(2 + i * 28, -72, 12, 8);
  ctx2d.fillRect(38, -96, 34, 8);
  ctx2d.fillRect(53, -118, 3, 22);
  ctx2d.fillStyle = "#e33e2b";
  ctx2d.beginPath();
  ctx2d.moveTo(56, -118); ctx2d.lineTo(74, -112); ctx2d.lineTo(56, -106);
  ctx2d.fill();
  ctx2d.restore();
}

function drawWorld(t) {
  const W = view.w, H = WORLD.H, groundY = WORLD.groundY;
  const sky = skyAt(dist);
  const grad = ctx2d.createLinearGradient(0, 0, 0, H);
  grad.addColorStop(0, rgb(sky.top));
  grad.addColorStop(1, rgb(sky.bot));
  ctx2d.fillStyle = grad;
  ctx2d.fillRect(0, -view.offsetY, W, H + view.offsetY);
  ctx2d.fillStyle = sky.phase > 0.55 && sky.phase < 0.85 ? "#ffb37a" : "#fff3a0";
  ctx2d.beginPath();
  ctx2d.arc(W - 100, 44 + sky.phase * 130, 26, 0, Math.PI * 2);
  ctx2d.fill();
  ctx2d.fillStyle = "rgba(255,255,255,.92)";
  const cloudOff = (dist * 0.18) % 340;
  for (let i = -1; i < Math.ceil(W / 340) + 1; i++) {
    const cx = i * 340 - cloudOff + 60;
    const cy = 44 + (i % 2) * 34;
    ctx2d.beginPath();
    ctx2d.ellipse(cx, cy, 44, 15, 0, 0, Math.PI * 2);
    ctx2d.ellipse(cx + 26, cy + 3, 30, 12, 0, 0, Math.PI * 2);
    ctx2d.fill();
  }
  const castleOff = (dist * 0.12) % 1500;
  for (let i = -1; i < Math.ceil(W / 1500) + 1; i++) {
    drawCastle(i * 1500 - castleOff + 320, groundY - 26, "rgba(30,50,90,.30)");
  }
  ctx2d.fillStyle = sky.phase > 0.55 && sky.phase < 0.85 ? "#b3763a" : "#43c04f";
  const hillOff = (dist * 0.42) % 420;
  for (let i = -1; i < Math.ceil(W / 420) + 1; i++) {
    const hx = i * 420 - hillOff;
    ctx2d.beginPath();
    ctx2d.arc(hx + 120, groundY + 6, 120, Math.PI, 0);
    ctx2d.fill();
  }
  ctx2d.fillStyle = sky.phase > 0.55 && sky.phase < 0.85 ? "#a8642f" : "#2ea843";
  const bushOff = (dist * 0.7) % 300;
  for (let i = -1; i < Math.ceil(W / 300) + 1; i++) {
    const bx = i * 300 - bushOff + 40;
    ctx2d.beginPath();
    ctx2d.ellipse(bx, groundY - 4, 34, 13, 0, 0, Math.PI * 2);
    ctx2d.ellipse(bx + 24, groundY - 2, 24, 10, 0, 0, Math.PI * 2);
    ctx2d.fill();
  }
  ctx2d.fillStyle = "#c85f26";
  ctx2d.fillRect(0, groundY, W, WORLD.GROUND_H);
  ctx2d.fillStyle = "#37b24d";
  ctx2d.fillRect(0, groundY, W, 10);
  ctx2d.strokeStyle = "#9c4517";
  ctx2d.lineWidth = 2;
  const tile = 46;
  const tOff = dist % tile;
  ctx2d.beginPath();
  for (let x = -tOff; x < W; x += tile) {
    ctx2d.moveTo(x, groundY + 12);
    ctx2d.lineTo(x, H);
  }
  ctx2d.moveTo(0, groundY + 36);
  ctx2d.lineTo(W, groundY + 36);
  ctx2d.stroke();

  for (const p of pads) drawPad(p, t);
  for (const s of springs) drawSpring(s);
  for (const p of platforms) drawPlatform(p);
  for (const b of blocks) drawBlock(b, t);
  for (const c of coins) drawCoin(c, t);
  for (const p of pickups) drawPickup(p, t);
  for (const o of obstacles) {
    if (o.kind === "pipe") drawPipe(o);
    else if (o.kind === "spike") drawSpike(o, t);
    else drawSwooper(o, t);
  }
  for (const p of particles) {
    ctx2d.globalAlpha = Math.max(0, Math.min(1, p.life * 2));
    ctx2d.fillStyle = p.color;
    ctx2d.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
  }
  ctx2d.globalAlpha = 1;
  ctx2d.fillStyle = "rgba(210,180,150,.7)";
  for (const d of dust) {
    ctx2d.beginPath();
    ctx2d.arc(d.x, d.y, 3.5 * d.life + 1, 0, Math.PI * 2);
    ctx2d.fill();
  }
  drawPlayer(t);

  ctx2d.textAlign = "center";
  const ty = -view.offsetY / 2;
  if (state === "ready") {
    ctx2d.fillStyle = "rgba(10,20,40,.45)";
    ctx2d.fillRect(0, -view.offsetY, W, H + view.offsetY);
    ctx2d.fillStyle = "#ffffff";
    ctx2d.font = "800 56px -apple-system, 'Segoe UI', Roboto, sans-serif";
    ctx2d.fillText("Pipe Dash", W / 2, 150 + ty);
    ctx2d.font = "600 21px -apple-system, 'Segoe UI', Roboto, sans-serif";
    ctx2d.fillText("Tap or press Space to start", W / 2, 194 + ty);
    ctx2d.font = "500 18px -apple-system, 'Segoe UI', Roboto, sans-serif";
    ctx2d.fillStyle = "#ffe9a8";
    ctx2d.fillText("One button only — jump. Tap again in mid-air to double jump.", W / 2, 232 + ty);
  } else if (state === "over") {
    ctx2d.fillStyle = "rgba(10,20,40,.5)";
    ctx2d.fillRect(0, -view.offsetY, W, H + view.offsetY);
    ctx2d.fillStyle = "#ffffff";
    ctx2d.font = "800 46px -apple-system, 'Segoe UI', Roboto, sans-serif";
    ctx2d.fillText("Wipeout!", W / 2, 150 + ty);
    ctx2d.font = "700 27px -apple-system, 'Segoe UI', Roboto, sans-serif";
    ctx2d.fillText("Score " + score() + "  ·  Best " + best, W / 2, 200 + ty);
    ctx2d.font = "600 20px -apple-system, 'Segoe UI', Roboto, sans-serif";
    ctx2d.fillStyle = "#ffe9a8";
    ctx2d.fillText("Tap or press Space to run again", W / 2, 240 + ty);
  }
  ctx2d.textAlign = "left";
}

// ---------- Main loop + silent watchdog ----------
let lastTs = 0;
let lastFrameAt = performance.now();
let rafId = null;
let watchdogKicks = 0;

function frame(ts) {
  rafId = requestAnimationFrame(frame);
  const dt = Math.min(0.033, (ts - lastTs) / 1000 || 0);
  lastTs = ts;
  lastFrameAt = performance.now();
  update(dt);
  const dpr = Number(canvas.dataset.dpr || 1);
  ctx2d.setTransform(dpr * view.scale, 0, 0, dpr * view.scale, 0, 0);
  ctx2d.translate(0, view.offsetY);
  if (shake > 0) {
    ctx2d.translate((Math.random() - 0.5) * 9 * shake, (Math.random() - 0.5) * 7 * shake);
  }
  drawWorld(ts / 1000);
  ctx2d.setTransform(1, 0, 0, 1, 0, 0);
}
// No timeouts, no interruptions: if the browser ever drops the frame
// loop, the watchdog quietly restarts it — nothing is ever shown.
setInterval(() => {
  if (performance.now() - lastFrameAt > 700) {
    if (watchdogKicks < 6) {
      watchdogKicks++;
      if (rafId) cancelAnimationFrame(rafId);
      lastTs = 0;
      rafId = requestAnimationFrame(frame);
    }
  } else {
    watchdogKicks = 0;
  }
}, 500);

// ---------- Input: one button — jump ----------
canvas.addEventListener("pointerdown", (e) => { e.preventDefault(); jump(); });
window.addEventListener("pointerup", () => jumpRelease());
window.addEventListener("keydown", (e) => {
  if (e.code === "Space" || e.code === "ArrowUp") {
    e.preventDefault();
    if (!e.repeat) jump();
  }
});
window.addEventListener("keyup", (e) => {
  if (e.code === "Space" || e.code === "ArrowUp") jumpRelease();
});
canvas.addEventListener("touchstart", (e) => e.preventDefault(), { passive: false });

const jumpBtn = document.getElementById("btnJump");
if (jumpBtn) {
  jumpBtn.addEventListener("pointerdown", (e) => { e.preventDefault(); jump(); });
  jumpBtn.addEventListener("pointerup", (e) => { e.preventDefault(); jumpRelease(); });
  jumpBtn.addEventListener("pointercancel", () => jumpRelease());
}

// Fullscreen — and rotate to landscape on phones.
const fsBtn = document.getElementById("fsBtn");
if (fsBtn) {
  fsBtn.addEventListener("click", async () => {
    const box = document.getElementById("gamebox");
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else if (box && box.requestFullscreen) {
        await box.requestFullscreen();
        if (screen.orientation && screen.orientation.lock) {
          await screen.orientation.lock("landscape").catch(() => {});
        }
      }
    } catch (e) { /* fullscreen unavailable here; the stage is already wide */ }
  });
}

const muteBtn = document.getElementById("muteBtn");
function paintMute() { muteBtn.textContent = muted ? "🔇 Sound off" : "🔊 Sound on"; }
muteBtn.addEventListener("click", () => {
  muted = !muted;
  try { localStorage.setItem(MUTE_KEY, muted ? "1" : "0"); } catch (e) {}
  paintMute();
});
paintMute();
resize();
syncHud();
rafId = requestAnimationFrame(frame);
}
