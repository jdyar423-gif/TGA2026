// Offline (JS) filters used only when pre-rendering texture buffers. RBJ audio-EQ-cookbook biquads.

export type OfflineBiquadKind = 'lowpass' | 'highpass' | 'bandpass' | 'peaking';

export class OfflineBiquad {
  private b0 = 1;
  private b1 = 0;
  private b2 = 0;
  private a1 = 0;
  private a2 = 0;
  private x1 = 0;
  private x2 = 0;
  private y1 = 0;
  private y2 = 0;

  constructor(kind: OfflineBiquadKind, freq: number, q: number, sampleRate: number, gainDb = 0) {
    this.set(kind, freq, q, sampleRate, gainDb);
  }

  set(kind: OfflineBiquadKind, freq: number, q: number, sampleRate: number, gainDb = 0): void {
    const f = Math.min(Math.max(freq, 5), sampleRate * 0.49);
    const w0 = (2 * Math.PI * f) / sampleRate;
    const cos = Math.cos(w0);
    const alpha = Math.sin(w0) / (2 * Math.max(q, 1e-4));
    let b0: number, b1: number, b2: number, a0: number, a1: number, a2: number;
    switch (kind) {
      case 'lowpass':
        b0 = (1 - cos) / 2; b1 = 1 - cos; b2 = (1 - cos) / 2;
        a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
        break;
      case 'highpass':
        b0 = (1 + cos) / 2; b1 = -(1 + cos); b2 = (1 + cos) / 2;
        a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
        break;
      case 'bandpass':
        b0 = alpha; b1 = 0; b2 = -alpha;
        a0 = 1 + alpha; a1 = -2 * cos; a2 = 1 - alpha;
        break;
      case 'peaking': {
        const A = Math.pow(10, gainDb / 40);
        b0 = 1 + alpha * A; b1 = -2 * cos; b2 = 1 - alpha * A;
        a0 = 1 + alpha / A; a1 = -2 * cos; a2 = 1 - alpha / A;
        break;
      }
    }
    this.b0 = b0 / a0;
    this.b1 = b1 / a0;
    this.b2 = b2 / a0;
    this.a1 = a1 / a0;
    this.a2 = a2 / a0;
  }

  process(x: number): number {
    const y = this.b0 * x + this.b1 * this.x1 + this.b2 * this.x2 - this.a1 * this.y1 - this.a2 * this.y2;
    this.x2 = this.x1;
    this.x1 = x;
    this.y2 = this.y1;
    this.y1 = y;
    return y;
  }

  /**
   * Filters `buf` in place. With `loop`, a warm-up pass first settles the filter state on the buffer's tail
   * so the result stays seamless when the buffer is looped.
   */
  run(buf: Float32Array, loop = false): void {
    if (loop) for (let i = 0; i < buf.length; i++) this.process(buf[i]);
    for (let i = 0; i < buf.length; i++) buf[i] = this.process(buf[i]);
  }
}

/** One-pole lowpass: y += a (x - y). */
export class OnePole {
  y = 0;
  constructor(public a: number) {}
  process(x: number): number {
    this.y += this.a * (x - this.y);
    return this.y;
  }
}
