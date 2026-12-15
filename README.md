# Pearls

A quiet, turn-based pearl-shooter set in a velvet jewel box. A strand of enchanted pearls winds along a
track toward the abyss; aim the pearl in the golden clasp, set it into the strand, and match three or
more to melt them away. Chain reactions call up spells of light that grow, swirl and fade.

**Play:** https://pieper.github.io/pearls/

- **iPhone / iPad:** open the link in Safari, then Share → *Add to Home Screen*. It runs full screen and
  works offline once installed. Requires iOS / iPadOS 26 or later (WebGPU).
- **Desktop:** any browser with WebGPU (Chrome, Edge, Safari 26+). Mouse or trackpad to aim, click to
  shoot, right-click or Space to swap.

Built from scratch in TypeScript and raw WebGPU: no engine, no three.js. Every surface (opalescent
pearls, tufted velvet, burl wood, gilt inlay) and every effect (the melt, the force ribbon, the
reaction-diffusion spells) is a hand-written WGSL shader.

## Development

```sh
npm install
npm run dev        # https://localhost:5192 (also on the LAN, for testing on a phone)
npm test           # simulation tests
npm run balance    # bots play every level and report win rates and danger
npm run build
```
