// Entry: parse URL params, load fonts (no network beyond our own origin), boot the Game, expose window.__game,
// then mount the DOM UI (title screen unless ?skipIntro=1; ?ui=0 boots without any UI).
import { Game, type GameOptions } from './Game';
import { installDebugApi } from './debug/api';
import { runBench, showBenchReport } from './debug/bench';
import type { WeatherKind } from './sim/clock/Clock';
import type { I18nVars } from './ui/types';
import { isLang, setLang, t } from './ui/i18n';
import { loadSettings } from './ui/settings';
import { UIRoot } from './ui/UIRoot';
import { buildUIView } from './ui/viewModel';
import { createUIActions } from './ui/actions';

const VERSION = '0.2.0-m1';
const q = new URLSearchParams(location.search);
// persisted settings first: they pick the language of the loading screen and the default quality preset
const settings = loadSettings();
const qLang = q.get('lang');
if (isLang(qLang)) settings.lang = qLang;
setLang(settings.lang);
const qQuality = q.get('quality');
if (qQuality === 'low' || qQuality === 'medium' || qQuality === 'high') settings.quality = qQuality;
const opts: GameOptions = {
  seed: Number(q.get('seed') ?? 1337) | 0,
  renderer: q.get('renderer') === 'webgl' ? 'webgl' : 'auto',
  quality: settings.quality,
  time: q.has('time') ? Number(q.get('time')) : 21,
  weather: (q.get('weather') ?? 'afterRain') as WeatherKind,
  norender: q.get('norender') === '1',
  bookmark: q.get('bookmark'),
  character: q.get('char') === 'yun' ? 'yun' : 'kai',
  lang: settings.lang,
};

const loading = document.createElement('div');
loading.id = 'loading';
loading.innerHTML = '<div class="ld-title"><b></b><span></span></div><div class="ld-bar"><i></i></div><div class="ld-msg"></div><div class="ld-tip"></div>';
(loading.querySelector('.ld-title b') as HTMLElement).textContent = t('game.title');
(loading.querySelector('.ld-title span') as HTMLElement).textContent = t('game.wordmark');
(loading.querySelector('.ld-tip') as HTMLElement).textContent = t(`loading.tip.${Math.floor(Math.random() * 6)}`);
document.body.appendChild(loading);
const setProgress = (key: string, f: number, vars?: I18nVars) => {
  (loading.querySelector('.ld-msg') as HTMLElement).textContent = t(key, vars);
  (loading.querySelector('.ld-bar i') as HTMLElement).style.width = `${Math.round(f * 100)}%`;
};

async function loadFonts(): Promise<void> {
  const faces = [['Medium', '500'], ['Bold', '700'], ['Black', '900']] as const;
  await Promise.all(faces.map(async ([file, weight]) => {
    const f = new FontFace('TR Sans', `url(./fonts/NotoSansTC-${file}.woff2)`, { weight });
    document.fonts.add(await f.load());
  }));
}

const canvas = document.getElementById('game') as HTMLCanvasElement;
const game = new Game(opts, canvas, setProgress);
window.addEventListener('error', (e) => game.errors.push(String(e.message)));
window.addEventListener('unhandledrejection', (e) => game.errors.push(String(e.reason)));
const origError = console.error.bind(console);
console.error = (...a: unknown[]) => { game.errors.push(a.map(String).join(' ')); origError(...a); };
installDebugApi(game, VERSION);

(async () => {
  try {
    await loadFonts();
    await game.start();
    if (q.get('ui') !== '0') {
      try { mountUI(); } catch (e) { console.error('UI failed to mount', e); } // the city stays playable without the UI
    }
    loading.classList.add('done');
    setTimeout(() => loading.remove(), 600);
    if (q.get('bench') === '1') {
      // frames per flyover point (default 90); automation passes a small number to keep software-GL runs short
      const report = await runBench(game, Math.max(2, Number(q.get('benchFrames') ?? 90) || 90));
      (window as unknown as { __game: { benchReport: unknown } }).__game.benchReport = report;
      showBenchReport(report);
      console.log('BENCH', JSON.stringify(report));
    }
  } catch (e) {
    game.errors.push(String(e));
    setProgress('loading.failed', 1, { error: String(e) });
    console.error(e);
  }
})();

/** HUD, phone and menus (src/ui). Mounted right after the world loads (same task as __game.ready), so bots can use
 *  window.__ui as soon as the game reports ready. */
function mountUI(): void {
  const ui = new UIRoot(createUIActions(game), settings, { version: VERSION });
  const prev = game.input.onAction;
  game.input.onAction = (a) => { prev?.(a); ui.handleAction(a); };
  game.onFrame.push((g, dt) => ui.update(buildUIView(g), dt * 1000));
  ui.show(q.get('skipIntro') === '1' || q.get('bench') === '1' ? 'hud' : 'title');
}
