# 🪐 Planet Clicker

Grow a dead rock into the Jewel of the Galaxy.

A 3D incremental game in the browser: click your planet to gather ⚡ energy,
spend it on terraforming upgrades, and watch the world physically change —
oceans rise, land turns green, cities ignite on the night side, moons and
rings appear in orbit.

## How to play

- **Click your planet** to gather energy; passive income ticks on its own.
- **Buy upgrades** — they chain-unlock: Core Heat → Oceans → Atmosphere →
  Clouds → Life → Civilization → Moons → Rings.
- **Stage up** from Barren Rock to Jewel of the Galaxy as your level grows.
- **🎨 Customize tab** — a free visual sandbox with presets (Mars, gas giant,
  lava world…) and sliders for every parameter. Switching back to Forge
  restores the look your upgrades earned.
- Progress auto-saves locally, with offline earnings while you're away.

## Tech

- [Three.js](https://threejs.org) — WebGL renderer, no build step
  (ES modules straight from a CDN)
- Fully procedural planets: GPU simplex-noise shaders for terrain
  (domain-warped continents, ridged mountains), self-shadowing clouds,
  atmospheric scattering, city lights, cratered moons
- HDR bloom + ACES filmic tone mapping via Three.js post-processing
- Zero dependencies to install, zero assets — every pixel is math

## Run locally

Any static server works:

```sh
npx serve .
```

Then open the printed URL.

---

Built with [Claude Code](https://claude.com/claude-code).
