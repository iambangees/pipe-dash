# Pipe Dash

A full-screen endless runner in a bright pipe-and-coins platform world.
The world auto-runs — you steer the runner. All art is drawn in code with
canvas shapes; there are no image or game assets.

**Live:** https://iambangees.github.io/pipe-dash/

## How to play

- **← →** — position the runner (the world keeps auto-running)
- **Space / ↑** — jump (release early for a short hop)
- **↓** — duck, and fast-fall when pressed mid-jump
- On-screen buttons appear on touch devices; ⛶ button goes full screen
- Land on brick platforms, bump **?** blocks from below for coins, bounce on
  springs, roll over boost pads. Pickups: **shield** (one free hit),
  **star** (6s of smashing through anything), **magnet** (8s of coins
  flying to you). The sky turns golden, then dusk, the longer you run.

## Tech

Fully client-side static site (`site/`), no build step. Canvas rendering
with a virtual 420-unit-high world scaled to fill any screen, parallax
clouds/castle/hills/bushes, a day-cycle sky, segment-based procedural
spawning (platforms, blocks, springs, boosters), a frame-loop watchdog,
tiny WebAudio sound effects with a mute toggle, and a PWA manifest +
service worker for offline play. Best score is saved on-device.

## Run locally

```sh
cd site && python3 -m http.server 8000
# open http://localhost:8000
```
