// A police siren voice playing the original pattern from siren.ts through a horn-speaker chain
// (square wave → band-pass → hard clip → lowpass). Segments are scheduled ~0.6 s ahead on the audio clock,
// so the pattern stays exact even when frames hitch. Doppler is applied through detune.

import type { AudioEnv } from '../env';
import { clamp } from '../util/math';
import { mkFilter, mkGain, mkOsc, mkPanner, mkShaper, NodeBag, setPannerPos } from '../util/nodes';
import { expTo, setAt, setTarget } from '../util/params';
import { SIREN_PATTERN, sirenFreqAt, sirenSegmentAt } from './siren';

const LOOKAHEAD = 0.6;

export class SirenVoice {
  readonly panner: PannerNode | null;
  private readonly bag = new NodeBag();
  private readonly osc: OscillatorNode;
  private readonly out: GainNode;
  private nextSeg: number;
  private nextStart: number;
  private released = false;

  constructor(private readonly env: AudioEnv, dest: AudioNode, positional: boolean, phase: number, now: number, level = 0.11) {
    const ctx = env.ctx;
    const b = this.bag;
    const t0 = now + 0.01;
    this.osc = b.add(mkOsc(ctx, 'square', sirenFreqAt(phase)));
    const band = b.add(mkFilter(ctx, 'bandpass', 1500, 0.8));
    const clip = b.add(mkShaper(ctx, env.res.curves.hard));
    const lp = b.add(mkFilter(ctx, 'lowpass', 4500, 0.7));
    this.out = b.add(mkGain(ctx, 0));
    this.osc.connect(band);
    band.connect(clip);
    clip.connect(lp);
    lp.connect(this.out);
    if (positional) {
      this.panner = b.add(mkPanner(ctx, 9, 0.9));
      this.out.connect(this.panner);
      this.panner.connect(dest);
    } else {
      this.panner = null;
      this.out.connect(dest);
    }
    setTarget(this.out.gain, level, t0, 0.05);
    // continue the looping pattern from `phase` seconds into it
    const { index, offset } = sirenSegmentAt(phase);
    const seg = SIREN_PATTERN[index];
    setAt(this.osc.frequency, sirenFreqAt(phase), t0);
    if (seg.glide) expTo(this.osc.frequency, seg.to, t0 + (seg.dur - offset));
    this.nextSeg = (index + 1) % SIREN_PATTERN.length;
    this.nextStart = t0 + (seg.dur - offset);
    b.start(this.osc, t0);
    this.schedule(now);
  }

  private schedule(now: number): void {
    // fell behind (tab hidden / long hitch): continue with the next segment, never schedule in the past
    if (this.nextStart < now) this.nextStart = now + 0.02;
    let guard = 0;
    while (this.nextStart < now + LOOKAHEAD && guard++ < 32) {
      const s = SIREN_PATTERN[this.nextSeg];
      setAt(this.osc.frequency, s.from, this.nextStart);
      if (s.glide) expTo(this.osc.frequency, s.to, this.nextStart + s.dur);
      this.nextStart += s.dur;
      this.nextSeg = (this.nextSeg + 1) % SIREN_PATTERN.length;
    }
  }

  update(now: number, dopplerCents: number): void {
    if (this.released) return;
    this.schedule(now);
    setTarget(this.osc.detune, clamp(dopplerCents, -150, 150), now, 0.06);
  }

  setPosition(x: number, y: number, z: number, now: number, jump = false): void {
    if (this.panner) setPannerPos(this.panner, x, y, z, now, jump ? 0 : 0.04);
  }

  release(now: number): void {
    if (this.released) return;
    this.released = true;
    setTarget(this.out.gain, 0, now, 0.08);
    this.bag.release(now + 0.5);
  }
}
