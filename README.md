# Pearls

A quiet, turn-based pearl-shooter set in a velvet jewel box. A strand of enchanted pearls winds along a
track toward the abyss; aim the pearl in the golden clasp, set it into the strand, and match three or
more to melt them away. Chain reactions call up spells of light that grow, swirl and fade.

- **Chains pay best:** every pearl melts for 10, but each stage of a chain reaction multiplies its
  own pearls (×2, ×3, ×4 …), and a chain earns a bonus when it ends that grows with its length
  (50, 150, 300, 500 …). Setting up a chain is worth far more than taking sets one at a time.
- **Special pearls** come to the clasp now and then (you see them first in the next-pearl slot):
  a **rainbow pearl** takes the colour of the first pearl it touches; a **fire pearl** keeps its
  colour, and when its set melts it bursts, taking one more pearl from each side. That can join two
  pearls that match (a chain) or part two that would have, so where you set it matters.

**Play:** https://pieper.github.io/pearls/

- **iPhone / iPad:** open the link in Safari, then Share → *Add to Home Screen*. It runs full screen,
  edge to edge: no frame, each track sized to fill the screen (foldables and iPads included), richer
  colour on wide-gamut screens, and an aim dial beside the track (slide to aim, lift to shoot). The small
  pearl beside the clasp shows what comes next; there is no swapping. Dragging on the board works
  too: the pearl flies away from your finger, so your finger never hides the target. Requires iOS / iPadOS 26 or later (WebGPU).
- **Updates and offline:** whenever the network answers, a launch or reload gets the latest version;
  without one (airplane mode) the installed copy plays. An update found while the app is open is
  applied at the next title screen, never in the middle of a game.
- **Your records:** the Hall of Pearls (your ten best games) and a jewel box are kept in this browser.
  Beside the score, a thread fills toward your best; pass it and a diamond is set, cut finer the
  further you go. Each level's best earns its own gem, and a few treasures are hidden. Nothing is
  random and nothing is ever taken away.
- **Desktop:** any browser with WebGPU (Chrome, Edge, Safari 26+). The pearl flies away from the
  pointer (as on a phone, where the finger stays behind the shot); click (or Space) to shoot.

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
