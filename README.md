# Pearls

A quiet, turn-based pearl-shooter set in a velvet jewel box. A strand of enchanted pearls winds along a
track toward the abyss; aim the pearl in the golden clasp, set it into the strand, and match three or
more to melt them away. Chain reactions call up spells of light that grow, swirl and fade.

**Play:** https://pieper.github.io/pearls/

- **iPhone / iPad:** open the link in Safari, then Share → *Add to Home Screen*. It runs full screen,
  with the board shaped to the screen and an aim dial below it (slide to aim, lift to shoot; tap the
  clasp or the next pearl to swap). Requires iOS / iPadOS 26 or later (WebGPU).
- **Updates and offline:** whenever the network answers, a launch or reload gets the latest version;
  without one (airplane mode) the installed copy plays. An update found while the app is open is
  applied at the next title screen, never in the middle of a game.
- **Your records:** the Hall of Pearls (your ten best games) and a jewel box are kept in this browser.
  Beside the score, a thread fills toward your best; pass it and a diamond is set, cut finer the
  further you go. Each level's best earns its own gem, and a few treasures are hidden. Nothing is
  random and nothing is ever taken away.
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
