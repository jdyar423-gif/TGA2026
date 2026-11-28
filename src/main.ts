// Entry: parse URL params, load fonts (no network beyond our own origin), boot the Game, expose window.__game.
import { Game, type GameOptions } from './Game';
import { installDebugApi } from './debug/api';
import { runBench, showBenchReport } from './debug/bench';
import type { WeatherKind } from './sim/clock/Clock';

const VERSION = '0.1.0-m0';
const q = new URLSearchParams(location.search);
const opts: GameOptions = {
  seed: Number(q.get('seed') ?? 1337) | 0,
  renderer: q.get('renderer') === 'webgl' ? 'webgl' : 'auto',
  quality: (['low', 'medium', 'high'].includes(q.get('quality') ?? '') ? q.get('quality') : 'medium') as GameOptions['quality'],
  time: q.has('time') ? Number(q.get('time')) : 21,
  weather: (q.get('weather') ?? 'afterRain') as WeatherKind,
  norender: q.get('norender') === '1',
  bookmark: q.get('bookmark'),
  character: q.get('char') === 'yun' ? 'yun' : 'kai',
  lang: q.get('lang') ?? 'zh-TW',
};

const loading = document.createElement('div');
loading.id = 'loading';
loading.innerHTML = '<div class="ld-title">台北狂飆<span>TAIPEI RUSH</span></div><div class="ld-bar"><i></i></div><div class="ld-msg"></div>';
document.body.appendChild(loading);
const setProgress = (msg: string, f: number) => {
  (loading.querySelector('.ld-msg') as HTMLElement).textContent = msg;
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
    loading.classList.add('done');
    setTimeout(() => loading.remove(), 600);
    if (q.get('bench') === '1') {
      const report = await runBench(game, 90);
      (window as unknown as { __game: { benchReport: unknown } }).__game.benchReport = report;
      showBenchReport(report);
      console.log('BENCH', JSON.stringify(report));
    }
  } catch (e) {
    game.errors.push(String(e));
    setProgress(`載入失敗：${String(e)}`, 1);
    console.error(e);
  }
})();
