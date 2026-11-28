// Public facade implementing IAudioEngine. The AudioContext is created lazily in resume() (must be a user
// gesture); before that, in Node tests, or after dispose() every method is a safe no-op that only remembers
// settings (volumes, radio station, garbage truck) to apply once audio starts.

import { AudioRuntime } from './AudioRuntime';
import { DEFAULT_VOLUMES, mergeVolumes } from './mixer';
import { isStationId, RADIO_STATIONS } from './music/styles';
import type { AudioDebugInfo, AudioEvent, AudioFrame, AudioVolumes, IAudioEngine, RadioStationInfo } from './types';

export interface AudioEngineOptions {
  /** Seed for generative music and ambience (default: varies per session). */
  seed?: number;
  /** AudioContext factory (tests inject a fake). Default: window.AudioContext / webkitAudioContext. */
  createContext?: () => AudioContext | null;
  /** Rethrow internal errors instead of logging each distinct one once (tests). */
  strict?: boolean;
  /**
   * Suspend the context while the page is hidden (default true). Without frames, continuous layers would
   * otherwise keep droning at their last state in a background tab.
   */
  suspendWhenHidden?: boolean;
}

type CtxCtor = new (opts?: AudioContextOptions) => AudioContext;

export class AudioEngine implements IAudioEngine {
  private ctx: AudioContext | null = null;
  private rt: AudioRuntime | null = null;
  private disposed = false;
  private volumes: AudioVolumes = { ...DEFAULT_VOLUMES };
  private station: number | null = null;
  private truck: { id: number | null; tune: 'elise' | 'prayer' } = { id: null, tune: 'elise' };
  private paused = false;
  private readonly seed: number;
  private readonly reported = new Set<string>();

  constructor(private readonly opts: AudioEngineOptions = {}) {
    this.seed = typeof opts.seed === 'number' && Number.isFinite(opts.seed) ? opts.seed >>> 0 : (Date.now() ^ 0x5eed1062) >>> 0;
  }

  get state(): 'suspended' | 'running' | 'closed' {
    if (this.disposed) return 'closed';
    const s = this.ctx?.state;
    if (s === 'running') return 'running';
    if (s === 'closed') return 'closed';
    return 'suspended';
  }

  async resume(): Promise<void> {
    if (this.disposed) return;
    if (!this.ctx) {
      const ctx = this.makeContext();
      if (!ctx) return;
      this.ctx = ctx;
      if (this.opts.suspendWhenHidden !== false && typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', this.onVisibility);
      }
      try {
        const rt = new AudioRuntime(ctx, { seed: this.seed, volumes: this.volumes });
        rt.setRadio(this.station);
        rt.setGarbageTruck(this.truck.id, this.truck.tune);
        if (this.paused) rt.setPaused(true);
        this.rt = rt;
      } catch (e) {
        this.rt = null;
        this.fail('init', e);
      }
    }
    const st = this.ctx.state as string;
    if (st === 'suspended' || st === 'interrupted') {
      try {
        await this.ctx.resume();
      } catch (e) {
        this.fail('resume', e);
      }
    }
  }

  update(frame: AudioFrame): void {
    const rt = this.live();
    if (!rt || !frame || !frame.player) return;
    try {
      rt.update(frame);
    } catch (e) {
      this.fail('update', e);
    }
  }

  trigger(ev: AudioEvent): void {
    const rt = this.live();
    if (!rt || !ev) return;
    try {
      rt.trigger(ev);
    } catch (e) {
      this.fail(`trigger:${ev.type}`, e);
    }
  }

  setVolumes(v: Partial<AudioVolumes>): void {
    if (!v || typeof v !== 'object') return;
    this.volumes = mergeVolumes(this.volumes, v);
    this.guard('setVolumes', (rt) => rt.setVolumes(this.volumes));
  }

  setRadio(station: number | null): void {
    this.station = isStationId(station) ? station : null;
    this.guard('setRadio', (rt) => rt.setRadio(this.station));
  }

  stations(): RadioStationInfo[] {
    return RADIO_STATIONS.map((s) => ({ ...s, names: s.names ? { ...s.names } : undefined }));
  }

  setGarbageTruck(sourceId: number | null, tune: 'elise' | 'prayer'): void {
    const id = typeof sourceId === 'number' && Number.isFinite(sourceId) ? sourceId : null;
    this.truck = { id, tune: tune === 'prayer' ? 'prayer' : 'elise' };
    this.guard('setGarbageTruck', (rt) => rt.setGarbageTruck(this.truck.id, this.truck.tune));
  }

  setPaused(paused: boolean): void {
    this.paused = paused === true;
    this.guard('setPaused', (rt) => rt.setPaused(this.paused));
  }

  debugInfo(): AudioDebugInfo {
    const base: AudioDebugInfo = {
      state: this.state,
      oneShots: 0,
      aiVoices: [],
      sirens: [],
      playerEngine: { kind: null, rpm: 0, gear: 0 },
      radio: { station: this.station, audible: false, item: null, section: null, bpm: 0, key: '', bar: 0 },
      garbageTruck: { sourceId: this.truck.id, tune: this.truck.tune, distance: null },
      layers: {},
      duck: 1,
    };
    if (!this.rt || this.disposed) return base;
    try {
      return { ...base, ...this.rt.debugInfo() };
    } catch (e) {
      this.fail('debugInfo', e);
      return base;
    }
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const rt = this.rt;
    const ctx = this.ctx;
    this.rt = null;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility);
    if (rt) {
      try {
        rt.dispose();
      } catch (e) {
        this.fail('dispose', e);
      }
    }
    if (ctx && ctx.state !== 'closed') {
      try {
        void ctx.close().catch(() => undefined);
      } catch {
        /* already closing */
      }
    }
  }

  private readonly onVisibility = (): void => {
    const ctx = this.ctx;
    if (!ctx || this.disposed || ctx.state === 'closed') return;
    try {
      if (document.hidden) void ctx.suspend().catch(() => undefined);
      else void ctx.resume().catch(() => undefined);
    } catch {
      /* context unavailable */
    }
  };

  private live(): AudioRuntime | null {
    if (this.disposed || !this.rt || !this.ctx) return null;
    return this.ctx.state === 'running' ? this.rt : null;
  }

  private guard(where: string, fn: (rt: AudioRuntime) => void): void {
    if (this.disposed || !this.rt) return;
    try {
      fn(this.rt);
    } catch (e) {
      this.fail(where, e);
    }
  }

  private makeContext(): AudioContext | null {
    try {
      if (this.opts.createContext) return this.opts.createContext();
      const g = globalThis as unknown as { AudioContext?: CtxCtor; webkitAudioContext?: CtxCtor };
      const Ctor = g.AudioContext ?? g.webkitAudioContext;
      return Ctor ? new Ctor({ latencyHint: 'interactive' }) : null;
    } catch (e) {
      this.fail('createContext', e);
      return null;
    }
  }

  private fail(where: string, e: unknown): void {
    if (this.opts.strict) throw e;
    const key = `${where}:${e instanceof Error ? e.message : String(e)}`;
    if (this.reported.has(key) || this.reported.size >= 20) return;
    this.reported.add(key);
    console.warn(`[audio] ${where} failed:`, e);
  }
}
