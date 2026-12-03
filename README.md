# Pipe Dash

A one-button endless runner that plays in a window on the page — a Chrome
dino-style run through a bright pipe-and-coins platform world. All art is
drawn in code with canvas shapes; there are no image or game assets.

**Live:** https://iambangees.github.io/pipe-dash/

## How to play

- **Tap / click / Space / ↑** — jump (release early for a short hop)
- **↓** — duck, and fast-fall when pressed mid-jump
- Leap the green pipes and spiky shells, duck under the purple swoopers,
  grab coins (+10). Speed ramps up with distance; best score is saved
  on-device.

## Tech

Fully client-side static site (`site/`), no build step. Canvas rendering
with parallax hills/clouds/bushes, a frame-loop watchdog (a stalled loop
restarts itself), tiny WebAudio sound effects with a mute toggle, and a
PWA manifest + service worker for offline play.

## Run locally

```sh
cd site && python3 -m http.server 8000
# open http://localhost:8000
```
