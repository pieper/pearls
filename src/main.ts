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
  return game;
}

/**
 * Offline play and updates. The service worker serves the latest deploy whenever the network answers
 * and the installed copy when it does not (sw.js, from tools/vite-plugin-sw.ts). A Home Screen app is
 * often resumed rather than reloaded, so on each return to the foreground we look for a new version;
 * once it has taken over, the page reloads at the next title card, never in the middle of a game.
 */
function serviceWorker(game: Game | undefined) {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return;
  const sw = navigator.serviceWorker;
  const hadController = !!sw.controller;
  let ready = false;
  const apply = () => { if (ready && (!game || game.hud.atTitle)) location.reload(); };
  // the script this page runs, and the one the newly arrived version runs (from its installed copy)
  const mine = document.querySelector<HTMLScriptElement>('script[type="module"][src]')?.src ?? '';
  const theirs = async () => {
    const html = await (await fetch(import.meta.env.BASE_URL)).text();
    const m = html.match(/<script[^>]*type="module"[^>]*src="([^"]+)"/);
    return m ? new URL(m[1], location.href).href : mine;
  };
  sw.addEventListener('controllerchange', () => {
    // the first install takes control of this very page: nothing to reload
    if (!hadController) return;
    // a launch already loads the newest page from the network; reload only if this one is older
    theirs().then((t) => { if (t !== mine) { ready = true; apply(); } }).catch(() => {});
  });
  if (game) game.hud.onTitle = apply;
  sw.register(`${import.meta.env.BASE_URL}sw.js`, { updateViaCache: 'none' }).then((reg) => {
    document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
  }).catch((e) => console.warn('[pearls] service worker', e));
}

boot().then((game) => serviceWorker(game), () => serviceWorker(undefined));
