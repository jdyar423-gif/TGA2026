// LOD transition evidence (M1-REN-003): fly the camera toward a chunk across its detail radius and grab a strip of frames
// showing the shell -> detail cross-fade (screen-door dither for ~0.6 s) instead of a pop. Output:
// reports/shots/lod_strip.png (+ the single frames in reports/shots/_tmp/). Usage: npx tsx tools/dev/lodstrip.mts [port]
import { chromium } from 'playwright';
import { spawn, execSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
const port = Number(process.argv[2] || 4321);
mkdirSync('reports/shots/_tmp', { recursive: true });
{
  const srv = spawn('npx', ['vite', 'preview', '--port', String(port), '--strictPort'], { cwd: process.cwd(), stdio: 'ignore', detached: true });
  await new Promise((r) => setTimeout(r, 4000));
  const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 960, height: 540 } });
  try {
    await p.goto(`http://127.0.0.1:${port}/?renderer=webgl&skipIntro=1&seed=5&time=14&weather=clear&ui=0`);
    await p.waitForFunction('window.__game && window.__game.ready', null, { timeout: 180000 });
    // a chunk centre ~60 m beyond the detail radius straight ahead (east along 中華路 from the zhonghua place)
    const info = await p.evaluate(`(() => { const g = __game; g.pause(true); const pl = g.places().find(q => q.id === 'zhonghua');
      g.gfx.world.fadeSec = 6; // slow motion: the 0.6 s dither spans ~2 frames of software GL, film it over several
      return { x: pl.x, z: pl.z }; })()`) as { x: number; z: number };
    const frames: { f: string; fading: number; detail: number }[] = [];
    const R = 320; // medium quality detail radius
    for (let i = 0; i < 8; i++) {
      const d = R + 50 - i * 14;   // camera distance to the focus chunk shrinks across the boundary
      await p.evaluate(`(() => { const g = __game; const x = ${info.x}, z = ${info.z};
        g.teleport(x - ${d}, z); g.gfx.rig.setFixed({ x: x - ${d}, y: 40, z: z + 6, clone() { return this; } }, { x: x - ${d} + 120, y: 4, z: z, clone() { return this; } }, 55);
        g.step(1); })()`);
      await p.waitForTimeout(450);
      const f = `reports/shots/_tmp/lod_${i}.png`;
      await p.screenshot({ path: f });
      const st = await p.evaluate('__game.gfx.world.stats') as { fading: number; chunksDetail: number };
      frames.push({ f, fading: st.fading, detail: st.chunksDetail });
    }
    console.log(JSON.stringify(frames));
    // label each frame with the number of chunks mid cross-fade (dithered) and the detail chunk count
    execSync(`montage ${frames.map((x, i) => `-label "#${i} fading=${x.fading} detail=${x.detail}" ${x.f}`).join(' ')} -tile 4x2 -geometry 480x270+3+3 -pointsize 18 reports/shots/lod_strip.png`);
  } finally { await b.close(); try { process.kill(-(srv.pid ?? 0)); } catch { srv.kill(); } }
}
