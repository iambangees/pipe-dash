"use strict";
/* Pipe Dash — a one-button endless runner in a bright platformer-style
   world. All art is drawn with canvas shapes (original, no game assets).
   Tap / Space to jump, Down to duck. Dodge pipes, spiky shells and
   swoopers; grab coins. */

// ---------- Pure helpers (unit-tested in Node) ----------
const WORLD = { W: 960, H: 420, GROUND_H: 64 };
WORLD.groundY = WORLD.H - WORLD.GROUND_H;

function speedAt(distancePx) {
  // Gentle start, steady ramp, firm cap.
  return Math.min(330 + distancePx * 0.011, 790);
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
function gapRange(speed) {
  // Spawn gap in px: always clearable, tighter as speed grows.
  return { min: Math.max(330, speed * 0.92), max: Math.max(520, speed * 1.55) };
}
function pickObstacle(r, distancePx) {
  // r in [0,1). Swoopers only appear once the run is going.
  if (distancePx > 6000 && r < 0.25) return "swooper";
  if (r < 0.62) return "pipe";
  return "spike";
}
function pipeHeight(r) { return 64 + Math.floor(r * 66); } // 64..129

if (typeof module !== "undefined" && module.exports) {
  module.exports = { WORLD, speedAt, meters, aabb, gapRange, pickObstacle, pipeHeight };
}
if (typeof document === "undefined") {
  // Node test environment: helpers only, no game boot.
} else {

// ---------- Setup ----------
const canvas = document.getElementById("game");
const ctx2d = canvas.getContext("2d");
const scoreEl = document.getElementById("score");
const coinsEl = document.getElementById("coins");
const bestEl = document.getElementById("best");
const stallEl = document.getElementById("stall");

const BEST_KEY = "pd-best";
const MUTE_KEY = "pd-mute";
let best = 0;
try { best = Number(localStorage.getItem(BEST_KEY)) || 0; } catch (e) {}
let muted = false;
try { muted = localStorage.getItem(MUTE_KEY) === "1"; } catch (e) {}

// ---------- Sound (tiny WebAudio bleeps) ----------
let AC = null;
function beep(freqA, freqB, dur, type, vol) {
  if (muted) return;
  try {
    if (!AC) AC = new (window.AudioContext || window.webkitAudioContext)();
    if (AC.state === "suspended") AC.resume();
    const t = AC.currentTime;
    const o = AC.createOscillator();
    const g = AC.createGain();
    o.type = type || "square";
    o.frequency.setValueAtTime(freqA, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(30, freqB), t + dur);
    g.gain.setValueAtTime(vol || 0.06, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g); g.connect(AC.destination);
    o.start(t); o.stop(t + dur + 0.02);
  } catch (e) { /* no audio; game continues */ }
}
const sfx = {
  jump() { beep(280, 640, 0.14, "square", 0.05); },
  coin() { beep(950, 950, 0.06, "sine", 0.07); setTimeout(() => beep(1420, 1420, 0.1, "sine", 0.07), 55); },
  die() { beep(220, 38, 0.35, "sawtooth", 0.08); },
};

// ---------- Game state ----------
const GRAV = 2650;
const JUMP_V = -1010;
const player = { x: 96, y: 0, w: 34, h: 48, vy: 0, duck: false, jumpCut: false };
player.y = WORLD.groundY - player.h;

let state = "ready"; // ready | run | over
let dist = 0;
let coinCount = 0;
let obstacles = [];
let coins = [];
let dust = [];
let spawnIn = 500;
let coinIn = 900;
let runTime = 0;
let shake = 0;

function reset() {
  dist = 0; coinCount = 0; runTime = 0;
  obstacles = []; coins = []; dust = [];
  spawnIn = 620; coinIn = 1000;
  player.y = WORLD.groundY - player.h;
  player.vy = 0; player.duck = false;
  shake = 0;
}

function score() { return meters(dist) + coinCount * 10; }

function jump() {
  if (state === "ready") { state = "run"; return; }
  if (state === "over") { reset(); state = "run"; return; }
  if (player.y >= WORLD.groundY - player.h - 0.5) {
    player.vy = JUMP_V;
    player.jumpCut = false;
    sfx.jump();
  }
}
function jumpRelease() {
  if (state === "run" && player.vy < -340 && !player.jumpCut) {
    player.vy = -340;
    player.jumpCut = true;
  }
}
function setDuck(on) {
  player.duck = on && state === "run";
  if (on && state === "run" && player.y < WORLD.groundY - player.h) {
    player.vy = Math.max(player.vy, 1500); // fast-fall
  }
}

// ---------- Spawning ----------
function spawnObstacle() {
  const kind = pickObstacle(Math.random(), dist);
  const x = WORLD.W + 60;
  if (kind === "pipe") {
    const h = pipeHeight(Math.random());
    obstacles.push({ kind, x, y: WORLD.groundY - h, w: 56, h });
  } else if (kind === "spike") {
    obstacles.push({ kind, x, y: WORLD.groundY - 30, w: 38, h: 30, phase: Math.random() * 6 });
  } else {
    // Swooper: flies at standing-head height — duck under it.
    obstacles.push({ kind, x, y: WORLD.groundY - 74, w: 44, h: 26, phase: Math.random() * 6 });
  }
  const g = gapRange(speedAt(dist));
  spawnIn = g.min + Math.random() * (g.max - g.min);
}
function spawnCoins() {
  const n = 4 + Math.floor(Math.random() * 3);
  const arc = Math.random() < 0.5;
  const baseY = WORLD.groundY - (arc ? 120 : 56);
  for (let i = 0; i < n; i++) {
    const lift = arc ? Math.sin((i / (n - 1)) * Math.PI) * 44 : 0;
    coins.push({ x: WORLD.W + 60 + i * 34, y: baseY - lift, r: 10, taken: false });
  }
  coinIn = 1400 + Math.random() * 2200;
}

// ---------- Update ----------
function update(dt) {
  if (state !== "run") return;
  runTime += dt;
  const speed = speedAt(dist);
  dist += speed * dt;

  // Player physics
  const targetH = player.duck ? 30 : 48;
  player.h += (targetH - player.h) * Math.min(1, dt * 22);
  player.vy += GRAV * dt;
  player.y += player.vy * dt;
  const floorY = WORLD.groundY - player.h;
  if (player.y >= floorY) {
    player.y = floorY;
    player.vy = 0;
    if (Math.random() < dt * 9) dust.push({ x: player.x + 4, y: WORLD.groundY - 3, life: 0.35 });
  }

  // Spawns
  spawnIn -= speed * dt;
  if (spawnIn <= 0) spawnObstacle();
  coinIn -= speed * dt;
  if (coinIn <= 0) spawnCoins();

  // Obstacles
  for (const o of obstacles) {
    o.x -= (speed + (o.kind === "spike" ? 26 : 0)) * dt;
    if (o.kind === "swooper") o.y = WORLD.groundY - 74 + Math.sin(runTime * 7 + o.phase) * 5;
  }
  obstacles = obstacles.filter((o) => o.x + o.w > -80);
  for (const o of obstacles) {
    const box = { x: player.x, y: player.y, w: player.w, h: player.h };
    if (aabb(box, o, o.kind === "pipe" ? 5 : 7)) return gameOver();
  }

  // Coins
  for (const c of coins) {
    c.x -= speed * dt;
    if (!c.taken) {
      const box = { x: c.x - c.r, y: c.y - c.r, w: c.r * 2, h: c.r * 2 };
      const p = { x: player.x, y: player.y, w: player.w, h: player.h };
      if (aabb(p, box, 2)) {
        c.taken = true;
        coinCount++;
        sfx.coin();
      }
    }
  }
  coins = coins.filter((c) => !c.taken && c.x > -40);

  // Dust
  for (const d of dust) { d.x -= speed * 0.55 * dt; d.life -= dt; }
  dust = dust.filter((d) => d.life > 0);

  if (shake > 0) shake = Math.max(0, shake - dt * 2.4);
  syncHud();
}

function gameOver() {
  state = "over";
  shake = 1;
  sfx.die();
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
}

// ---------- Drawing ----------
function drawPlayer(t) {
  const { x, y, w } = player;
  const h = player.h;
  const legSwing = state === "run" && player.y >= WORLD.groundY - h - 0.5
    ? Math.sin(t * 18) * 6 : 0;
  ctx2d.save();
  ctx2d.translate(x, y);
  // legs (brown shoes, blue legs)
  ctx2d.fillStyle = "#2743c7";
  ctx2d.fillRect(5, h - 14, 9, 14 - Math.max(0, legSwing));
  ctx2d.fillRect(w - 14, h - 14, 9, 14 - Math.max(0, -legSwing));
  ctx2d.fillStyle = "#6b3a1e";
  ctx2d.fillRect(3, h - 4 - Math.max(0, legSwing), 13, 4);
  ctx2d.fillRect(w - 16, h - 4 - Math.max(0, -legSwing), 13, 4);
  // body (blue overalls, red shirt sleeves)
  ctx2d.fillStyle = "#2743c7";
  ctx2d.fillRect(6, h - 30, w - 12, 18);
  ctx2d.fillStyle = "#e33e2b";
  ctx2d.fillRect(2, h - 30, 7, 12);
  ctx2d.fillRect(w - 9, h - 30, 7, 12);
  if (!player.duck || h > 40) {
    // head
    ctx2d.fillStyle = "#f2b183";
    ctx2d.fillRect(8, 8, w - 16, 14);
    // cap
    ctx2d.fillStyle = "#e33e2b";
    ctx2d.fillRect(6, 0, w - 12, 9);
    ctx2d.fillRect(w - 12, 7, 10, 4);
    // eye
    ctx2d.fillStyle = "#20202c";
    ctx2d.fillRect(w - 14, 13, 3, 4);
  } else {
    // ducking: cap low over the body
    ctx2d.fillStyle = "#e33e2b";
    ctx2d.fillRect(4, h - 34, w - 8, 8);
    ctx2d.fillStyle = "#f2b183";
    ctx2d.fillRect(10, h - 27, w - 20, 6);
  }
  ctx2d.restore();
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
  // spiky shell creature: green dome with spikes + feet
  const bob = Math.sin(t * 10 + o.phase) * 1.5;
  ctx2d.fillStyle = "#20202c";
  ctx2d.fillRect(4, o.h - 5, 9, 5);
  ctx2d.fillRect(o.w - 13, o.h - 5, 9, 5);
  ctx2d.fillStyle = "#1f9d43";
  ctx2d.beginPath();
  ctx2d.arc(o.w / 2, o.h - 4 + bob, o.w / 2 - 2, Math.PI, 0);
  ctx2d.fill();
  ctx2d.fillStyle = "#e8f7e8";
  for (let i = 0; i < 4; i++) {
    const sx = 6 + i * 9;
    ctx2d.beginPath();
    ctx2d.moveTo(sx, o.h - 16 + bob);
    ctx2d.lineTo(sx + 4, o.h - 27 + bob);
    ctx2d.lineTo(sx + 8, o.h - 16 + bob);
    ctx2d.fill();
  }
  ctx2d.fillStyle = "#20202c";
  ctx2d.fillRect(6, o.h - 14 + bob, 4, 4); // eye
  ctx2d.restore();
}

function drawSwooper(o, t) {
  ctx2d.save();
  ctx2d.translate(o.x, o.y);
  const flap = Math.sin(t * 22 + o.phase) * 6;
  ctx2d.fillStyle = "#7a4fd0";
  ctx2d.beginPath(); // wing
  ctx2d.moveTo(6, 8);
  ctx2d.lineTo(-8, 2 - flap);
  ctx2d.lineTo(10, 16);
  ctx2d.fill();
  ctx2d.fillStyle = "#9a6ff0";
  ctx2d.beginPath();
  ctx2d.ellipse(o.w / 2, o.h / 2, o.w / 2, o.h / 2, 0, 0, Math.PI * 2);
  ctx2d.fill();
  ctx2d.fillStyle = "#ffd43b"; // beak
  ctx2d.beginPath();
  ctx2d.moveTo(2, o.h / 2 - 2);
  ctx2d.lineTo(-7, o.h / 2 + 2);
  ctx2d.lineTo(2, o.h / 2 + 5);
  ctx2d.fill();
  ctx2d.fillStyle = "#20202c";
  ctx2d.fillRect(10, o.h / 2 - 5, 4, 4);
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
  ctx2d.beginPath(); ctx2d.arc(0, 0, c.r - 3, 0, Math.PI * 2); ctx2d.stroke();
  ctx2d.restore();
}

function drawWorld(t) {
  const { W, H, groundY } = WORLD;
  // Sky
  const sky = ctx2d.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, "#5db9f5");
  sky.addColorStop(1, "#bfe8ff");
  ctx2d.fillStyle = sky;
  ctx2d.fillRect(0, 0, W, H);
  // Sun
  ctx2d.fillStyle = "#fff3a0";
  ctx2d.beginPath(); ctx2d.arc(W - 90, 56, 26, 0, Math.PI * 2); ctx2d.fill();
  // Clouds (far parallax)
  ctx2d.fillStyle = "#ffffff";
  const cloudOff = (dist * 0.18) % 340;
  for (let i = -1; i < 4; i++) {
    const cx = i * 340 - cloudOff + 60;
    const cy = 44 + (i % 2) * 34;
    ctx2d.beginPath();
    ctx2d.ellipse(cx, cy, 44, 15, 0, 0, Math.PI * 2);
    ctx2d.ellipse(cx + 26, cy + 3, 30, 12, 0, 0, Math.PI * 2);
    ctx2d.fill();
  }
  // Hills (mid parallax)
  ctx2d.fillStyle = "#43c04f";
  const hillOff = (dist * 0.42) % 420;
  for (let i = -1; i < 4; i++) {
    const hx = i * 420 - hillOff;
    ctx2d.beginPath();
    ctx2d.arc(hx + 120, groundY + 6, 120, Math.PI, 0);
    ctx2d.fill();
  }
  // Bushes (near parallax)
  ctx2d.fillStyle = "#2ea843";
  const bushOff = (dist * 0.7) % 300;
  for (let i = -1; i < 5; i++) {
    const bx = i * 300 - bushOff + 40;
    ctx2d.beginPath();
    ctx2d.ellipse(bx, groundY - 4, 34, 13, 0, 0, Math.PI * 2);
    ctx2d.ellipse(bx + 24, groundY - 2, 24, 10, 0, 0, Math.PI * 2);
    ctx2d.fill();
  }
  // Ground: brick-brown with a green top strip and scrolling tile seams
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

  // Coins, obstacles, dust, player
  for (const c of coins) drawCoin(c, t);
  for (const o of obstacles) {
    if (o.kind === "pipe") drawPipe(o);
    else if (o.kind === "spike") drawSpike(o, t);
    else drawSwooper(o, t);
  }
  ctx2d.fillStyle = "rgba(210,180,150,.7)";
  for (const d of dust) {
    ctx2d.beginPath();
    ctx2d.arc(d.x, d.y, 3.5 * d.life + 1, 0, Math.PI * 2);
    ctx2d.fill();
  }
  drawPlayer(t);

  // Overlays
  ctx2d.textAlign = "center";
  if (state === "ready") {
    ctx2d.fillStyle = "rgba(10,20,40,.45)";
    ctx2d.fillRect(0, 0, W, H);
    ctx2d.fillStyle = "#ffffff";
    ctx2d.font = "800 54px -apple-system, 'Segoe UI', Roboto, sans-serif";
    ctx2d.fillText("Pipe Dash", W / 2, 168);
    ctx2d.font = "600 21px -apple-system, 'Segoe UI', Roboto, sans-serif";
    ctx2d.fillText("Tap, click or press Space to jump · Down to duck", W / 2, 214);
    ctx2d.font = "500 17px -apple-system, 'Segoe UI', Roboto, sans-serif";
    ctx2d.fillStyle = "#ffe9a8";
    ctx2d.fillText("Dodge the pipes and shells. Duck under swoopers. Grab the coins.", W / 2, 246);
  } else if (state === "over") {
    ctx2d.fillStyle = "rgba(10,20,40,.5)";
    ctx2d.fillRect(0, 0, W, H);
    ctx2d.fillStyle = "#ffffff";
    ctx2d.font = "800 44px -apple-system, 'Segoe UI', Roboto, sans-serif";
    ctx2d.fillText("Wipeout!", W / 2, 160);
    ctx2d.font = "700 26px -apple-system, 'Segoe UI', Roboto, sans-serif";
    ctx2d.fillText("Score " + score() + "  ·  Best " + best, W / 2, 208);
    ctx2d.font = "600 19px -apple-system, 'Segoe UI', Roboto, sans-serif";
    ctx2d.fillStyle = "#ffe9a8";
    ctx2d.fillText("Tap or press Space to run again", W / 2, 248);
  }
  ctx2d.textAlign = "left";
}

// ---------- Main loop + watchdog ----------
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
  ctx2d.save();
  if (shake > 0) {
    ctx2d.translate((Math.random() - 0.5) * 9 * shake, (Math.random() - 0.5) * 7 * shake);
  }
  drawWorld(ts / 1000);
  ctx2d.restore();
}
// If the browser ever drops the rAF loop (it happened to In-Game-Me),
// restart it; only if that keeps failing do we show a note.
setInterval(() => {
  if (performance.now() - lastFrameAt > 700) {
    if (watchdogKicks < 3) {
      watchdogKicks++;
      if (rafId) cancelAnimationFrame(rafId);
      lastTs = 0;
      rafId = requestAnimationFrame(frame);
    } else if (stallEl) {
      stallEl.style.display = "block";
    }
  } else {
    watchdogKicks = 0;
    if (stallEl) stallEl.style.display = "none";
  }
}, 500);

// ---------- Input ----------
canvas.addEventListener("pointerdown", (e) => { e.preventDefault(); jump(); });
window.addEventListener("pointerup", () => jumpRelease());
window.addEventListener("keydown", (e) => {
  if (e.code === "Space" || e.code === "ArrowUp") {
    e.preventDefault();
    if (!e.repeat) jump();
  } else if (e.code === "ArrowDown") {
    e.preventDefault();
    setDuck(true);
  }
});
window.addEventListener("keyup", (e) => {
  if (e.code === "Space" || e.code === "ArrowUp") jumpRelease();
  if (e.code === "ArrowDown") setDuck(false);
});
canvas.addEventListener("touchstart", (e) => e.preventDefault(), { passive: false });

const muteBtn = document.getElementById("muteBtn");
function paintMute() { muteBtn.textContent = muted ? "🔇 Sound off" : "🔊 Sound on"; }
muteBtn.addEventListener("click", () => {
  muted = !muted;
  try { localStorage.setItem(MUTE_KEY, muted ? "1" : "0"); } catch (e) {}
  paintMute();
});
paintMute();
syncHud();
rafId = requestAnimationFrame(frame);
}
