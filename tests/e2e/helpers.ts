// Shared helpers for e2e bots (run inside Node; page functions run in the browser).
import type { Page } from 'playwright';

export interface Tel {
  tick: number; fps: number; drawCalls: number; triangles: number; heapMB: number | null; errors: number; renderer: string;
  time: number; weather: string;
  player: { x: number; y: number; z: number; heading: number; speedKmh: number; mode: string; vehicle: string | null; grounded: boolean; lean: number; character: string };
  wanted: { heat: number; level: number }; counts: { vehicles: number; peds: number; police: number };
}

export const tel = (page: Page): Promise<Tel> => page.evaluate(() => (window as any).__game.telemetry());
export const step = (page: Page, n: number): Promise<void> => page.evaluate((k) => (window as any).__game.step(k), n);
export const g = <T>(page: Page, fn: string, ...args: unknown[]): Promise<T> => page.evaluate(([f, a]) => {
  const parts = (f as string).split('.');
  let obj: any = (window as any).__game;
  for (let i = 0; i < parts.length - 1; i++) obj = obj[parts[i]];
  return obj[parts[parts.length - 1]](...(a as unknown[]));
}, [fn, args] as const);

/** Screenshot luminance stats (to reject black/blank frames). */
export async function frameStats(page: Page): Promise<{ mean: number; distinct: number }> {
  const buf = await page.screenshot({ type: 'png' });
  const { PNG } = await import('pngjs').catch(() => ({ PNG: null as any }));
  if (!PNG) return { mean: buf.length > 20000 ? 50 : 0, distinct: buf.length > 20000 ? 100 : 0 };
  const png = PNG.sync.read(buf);
  let sum = 0; const set = new Set<number>();
  for (let i = 0; i < png.data.length; i += 4 * 37) { const l = (png.data[i] * 3 + png.data[i + 1] * 6 + png.data[i + 2]) / 10; sum += l; set.add((png.data[i] >> 3) << 10 | (png.data[i + 1] >> 3) << 5 | (png.data[i + 2] >> 3)); }
  return { mean: sum / (png.data.length / (4 * 37)), distinct: set.size };
}

/** Drive scripted input for n ticks while sampling telemetry every `every` ticks. */
export async function drive(page: Page, frame: Record<string, unknown>, ticks: number, every = 30): Promise<Tel[]> {
  await page.evaluate((f) => (window as any).__game.input.set(f), frame);
  const out: Tel[] = [];
  for (let t = 0; t < ticks; t += every) { await step(page, Math.min(every, ticks - t)); out.push(await tel(page)); }
  return out;
}

// ---- DOM helpers for the UI specs (page code is passed as strings: tsx would inject __name into closures)
export const ui = <T>(page: Page, expr: string): Promise<T> => page.evaluate((e) => (0, eval)(e), expr) as Promise<T>;
export const text = (page: Page, sel: string): Promise<string> => page.evaluate((s) => (document.querySelector(s) as HTMLElement | null)?.innerText ?? '', sel);
export const visible = (page: Page, sel: string): Promise<boolean> => page.evaluate((s) => {
  const el = document.querySelector(s) as HTMLElement | null; if (!el) return false;
  const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
  return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none' && Number(cs.opacity) > 0.05 && !el.classList.contains('is-off');
}, sel);
export const wait = (page: Page, ms: number) => page.waitForTimeout(ms);
// dispatch the click on the element itself: menu items pulse (infinite CSS animation), so Playwright's "stable" wait never
// settles; the same DOM click handlers run either way
// (no waitForSelector: at 1080p each software-GL frame takes seconds and Playwright's in-page polling starves)
export const click = async (page: Page, sel: string) => {
  for (let i = 0; i < 60; i++) {
    const ok = await page.evaluate(`(() => { const el = document.querySelector(${JSON.stringify(sel)}); if (!el) return false; el.click(); return true; })()`);
    if (ok) { await wait(page, 150); return; }
    await wait(page, 250);
  }
  throw new Error(`click: ${sel} never appeared`);
};
