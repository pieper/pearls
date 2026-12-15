// Pearls bootstrap: WebGPU, the game, the service worker and (with ?debug=1) the debug surface.
import { initGpu } from './gpu/device';
import { installDebug } from './debug/api';
import { Game } from './game';

const params = new URLSearchParams(location.search);
const DEBUG = params.has('debug');

function fatal(msg: string) {
  const el = document.getElementById('fatal')!;
  el.hidden = false;
  el.textContent = msg;
}

async function boot() {
  const canvas = document.getElementById('gpu') as HTMLCanvasElement;
  let gpu;
  try {
    gpu = await initGpu(canvas);
  } catch (e) {
    fatal(String((e as Error).message || e));
    throw e;
  }
  gpu.device.lost.then((info) => { if (info.reason !== 'destroyed') fatal(`The graphics device was lost (${info.reason}). Reload to continue.`); });
  const seed = params.has('seed') ? Number(params.get('seed')) >>> 0 : (Math.random() * 2 ** 32) >>> 0;
  const game = new Game(gpu, document.getElementById('hud')!, seed);
  game.keepAliveHidden = DEBUG;
  game.start();
  if (params.has('level')) { game.hud.close(); game.sim.newGame(Number(params.get('level')) | 0); game.paused = false; }
  if (DEBUG) installDebug(game.debugHooks(), { game, sim: game.sim, gpu });
}

if ('serviceWorker' in navigator && import.meta.env.PROD) {
  navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch((e) => console.warn('[pearls] service worker', e));
}

boot();
