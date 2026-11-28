// Activity overlay: street-race countdown/position card and the 夾娃娃機 claw-machine view (top-down box, prizes,
// claw crosshair, timer). Arrow keys / WASD move the claw and Space drops while a claw game is running.
import type { UIView, UIActions } from './types';
import { h } from './dom';
import { t } from './i18n';

const PRIZE_COLORS = ['#c98a4b', '#f2c230', '#8fd16a', '#ffd23f', '#e2402c', '#5fb0ff'];

export class ActivityOverlay {
  readonly el: HTMLElement;
  private race: HTMLElement; private raceBig: HTMLElement; private raceSub: HTMLElement;
  private claw: HTMLElement; private canvas: HTMLCanvasElement; private clawInfo: HTMLElement;
  private kind: string | null = null;
  private keyHandler = (e: KeyboardEvent) => this.onKey(e);

  constructor(private actions: UIActions) {
    this.raceBig = h('div', { style: 'font:900 calc(var(--tr-u)*120) "TR Sans",sans-serif;color:#fff;text-shadow:0 0 calc(var(--tr-u)*18) rgba(0,0,0,.6);text-align:center' });
    this.raceSub = h('div', { style: 'font:700 calc(var(--tr-u)*26) "TR Sans",sans-serif;color:#fff;text-align:center;text-shadow:0 2px 6px rgba(0,0,0,.6)' });
    this.race = h('div', { style: 'position:absolute;left:50%;top:18%;transform:translateX(-50%);display:none;pointer-events:none' }, this.raceBig, this.raceSub);
    this.canvas = h('canvas', { width: 420, height: 420, style: 'width:calc(var(--tr-u)*420);height:calc(var(--tr-u)*420);border-radius:calc(var(--tr-u)*14);background:#1b1e26;border:calc(var(--tr-u)*6) solid #ff4fa3;box-shadow:0 0 calc(var(--tr-u)*40) rgba(255,79,163,.45)' });
    this.clawInfo = h('div', { style: 'font:700 calc(var(--tr-u)*22) "TR Sans",sans-serif;color:#fff;text-align:center;margin-top:calc(var(--tr-u)*10)' });
    this.claw = h('div', { style: 'position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);display:none;padding:calc(var(--tr-u)*18);background:rgba(10,12,18,.78);border-radius:calc(var(--tr-u)*18)' },
      h('div', { style: 'font:900 calc(var(--tr-u)*30) "TR Sans",sans-serif;color:#ffd23f;text-align:center;margin-bottom:calc(var(--tr-u)*10)', 'data-i18n': 'claw.title' }, t('claw.title')),
      this.canvas, this.clawInfo);
    this.el = h('div', { class: 'tr-activity', style: 'position:fixed;inset:0;pointer-events:none;z-index:30' }, this.race, this.claw);
  }

  private onKey(e: KeyboardEvent): void {
    if (this.kind !== 'claw') return;
    const map: Record<string, 'left' | 'right' | 'up' | 'down' | 'drop'> = { ArrowLeft: 'left', KeyA: 'left', ArrowRight: 'right', KeyD: 'right', ArrowUp: 'up', KeyW: 'up', ArrowDown: 'down', KeyS: 'down', Space: 'drop', Enter: 'drop' };
    const cmd = map[e.code];
    if (!cmd) return;
    e.preventDefault(); e.stopPropagation();
    this.actions.clawInput(cmd);
  }

  update(v: UIView): void {
    const k = v.activity.kind;
    if (k !== this.kind) {
      if (k === 'claw') window.addEventListener('keydown', this.keyHandler, { capture: true });
      else if (this.kind === 'claw') window.removeEventListener('keydown', this.keyHandler, { capture: true });
      this.kind = k;
      this.race.style.display = k === 'race' ? 'block' : 'none';
      this.claw.style.display = k === 'claw' ? 'block' : 'none';
    }
    const d = v.activity.data;
    if (k === 'race') {
      const cd = Number(d.countdown);
      this.raceBig.textContent = cd > 0 ? t('race.countdown', { n: Math.ceil(cd) }) : Number(d.time) < 1.2 ? t('race.go') : '';
      this.raceSub.textContent = `${t(String(d.titleKey))} · ${t('race.obj.cp', { n: Number(d.cp), total: Number(d.total) })} · ${t('race.obj.rank', { rank: Number(d.rank) })} · ${Number(d.time).toFixed(1)} s`;
    } else if (k === 'claw') this.drawClaw(d);
  }

  private drawClaw(d: Record<string, number | string>): void {
    const g = this.canvas.getContext('2d')!; const W = this.canvas.width;
    g.clearRect(0, 0, W, W);
    // glass box: plush pile
    g.fillStyle = '#2a2f3c'; g.fillRect(0, 0, W, W);
    g.fillStyle = 'rgba(255,255,255,0.05)'; for (let i = 0; i < 8; i++) g.fillRect(i * W / 8, 0, 1, W);
    const prizes = String(d.prizes || '').split(';').filter(Boolean).map((s) => s.split(',').map(Number));
    for (const [x, y, kind] of prizes) {
      g.fillStyle = PRIZE_COLORS[kind % PRIZE_COLORS.length];
      g.beginPath(); g.arc(x * W, y * W, W * 0.055, 0, Math.PI * 2); g.fill();
      g.fillStyle = '#111'; g.beginPath(); g.arc(x * W - W * 0.017, y * W - W * 0.01, W * 0.008, 0, Math.PI * 2); g.arc(x * W + W * 0.017, y * W - W * 0.01, W * 0.008, 0, Math.PI * 2); g.fill();
    }
    // the claw: crosshair + three prongs (closing while dropping)
    const cx = Number(d.x) * W, cy = Number(d.y) * W, phase = String(d.phase);
    const open = phase === 'aim' ? 1 : 0.45;
    g.strokeStyle = '#e8e8e8'; g.lineWidth = 4;
    g.beginPath(); g.arc(cx, cy, W * 0.03, 0, Math.PI * 2); g.stroke();
    for (let i = 0; i < 3; i++) { const a = i * Math.PI * 2 / 3 - Math.PI / 2; g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * W * 0.07 * open, cy + Math.sin(a) * W * 0.07 * open); g.stroke(); }
    if (phase === 'aim') { g.setLineDash([6, 6]); g.strokeStyle = 'rgba(255,79,163,.6)'; g.beginPath(); g.moveTo(cx, 0); g.lineTo(cx, W); g.moveTo(0, cy); g.lineTo(W, cy); g.stroke(); g.setLineDash([]); }
    const result = String(d.result || '');
    this.clawInfo.textContent = phase === 'result' && result ? (result.startsWith('prize.') ? t('claw.win', { prize: t(result) }) : t(result))
      : `${t('claw.hint')} · ${t('claw.time', { s: Math.ceil(Number(d.t)) })} · ${t('claw.cost')}`;
  }
}
