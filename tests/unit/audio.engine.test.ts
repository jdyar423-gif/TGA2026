import { describe, expect, it } from 'vitest';
import { AudioEngine, createAudioEngine, type AudioEventType, type AudioFrame, type VehicleSoundKind } from '../../src/audio';
import { EVENT_TYPES } from '../../src/audio/sfx/Sfx';
import { FakeAudioContext } from './helpers/fakeWebAudio';
import { makeFrame, orbitingSources } from './helpers/frames';

describe('audio engine without an AudioContext (Node / before the first user gesture)', () => {
  it('starts suspended and every method is a safe no-op', async () => {
    expect((globalThis as { AudioContext?: unknown }).AudioContext).toBeUndefined();
    const a = createAudioEngine();
    expect(a.state).toBe('suspended');
    a.update(makeFrame());
    a.update(makeFrame({}, { mode: 'vehicle', vehicleKind: 'scooter', speed: 10, throttle: 1, rpm01: 0.8 }));
    for (const type of EVENT_TYPES) {
      a.trigger({ type });
      a.trigger({ type, x: 3, y: 0, z: 4, intensity: 1, variant: 2 });
    }
    a.setVolumes({ master: 0.5, music: 2, sfx: Number.NaN });
    a.setRadio(1);
    a.setRadio(7);
    a.setRadio(null);
    a.setGarbageTruck(42, 'prayer');
    a.setGarbageTruck(null, 'elise');
    a.setPaused?.(true);
    await expect(a.resume()).resolves.toBeUndefined();
    expect(a.state).toBe('suspended');
    a.dispose();
    expect(a.state).toBe('closed');
    await a.resume();
    expect(a.state).toBe('closed');
    a.update(makeFrame());
    a.trigger({ type: 'horn' });
    a.dispose();
  });

  it('lists the two original stations with i18n keys and display fallbacks', () => {
    const st = createAudioEngine().stations();
    expect(st.map((s) => s.id)).toEqual([0, 1]);
    expect(st[0].freq).toBe('FM 91.3');
    expect(st[1].freq).toBe('AM 1062');
    expect(st[0].names?.['zh-TW']).toBe('城市夜曲');
    expect(st[1].names?.['zh-TW']).toBe('夜市電台');
    for (const s of st) expect(s.nameKey).toMatch(/^radio\./);
    st[0].freq = 'mutated';
    expect(createAudioEngine().stations()[0].freq).toBe('FM 91.3');
  });

  it('remembers settings before audio starts', () => {
    const a = new AudioEngine({ seed: 1 });
    a.setRadio(1);
    a.setGarbageTruck(7, 'prayer');
    const info = a.debugInfo();
    expect(info.state).toBe('suspended');
    expect(info.radio.station).toBe(1);
    expect(info.garbageTruck).toMatchObject({ sourceId: 7, tune: 'prayer' });
  });
});

// ---------------------------------------------------------------------------------------------------------

function setup(seed = 7): { ctx: FakeAudioContext; a: AudioEngine } {
  const ctx = new FakeAudioContext();
  const a = new AudioEngine({ seed, strict: true, createContext: () => ctx as unknown as AudioContext });
  return { ctx, a };
}

function drive(a: AudioEngine, ctx: FakeAudioContext, seconds: number, frame: (t: number) => AudioFrame, step = 1 / 30): void {
  const t0 = ctx.currentTime;
  for (let t = 0; t < seconds; t += step) {
    a.update({ ...frame(t0 + t), dt: step });
    ctx.advance(step);
  }
}

function busyFrame(t: number, kind: VehicleSoundKind | null, over: Partial<AudioFrame> = {}): AudioFrame {
  const sources = orbitingSources(20, t, [{}, {}, {}, {}, {}, {}, {}, { siren: true }, {}, {}, { id: 900 }]);
  const throttle = 0.5 + 0.5 * Math.sin(t * 0.7);
  return makeFrame(
    {
      clock: { hours: (18 + t / 10) % 24 },
      weather: { rain: 0.5 + 0.5 * Math.sin(t * 0.1), wind: 0.6 },
      ambience: { traffic: 0.9, crowd: 0.8, market: 0.7, temple: 0.6, cicadas: 0.5 },
      sources,
      listener: { x: 0, y: 1.6, z: 0, heading: t * 0.2 },
      ...over,
    },
    kind
      ? { mode: 'vehicle', vehicleKind: kind, speed: 4 + 10 * throttle, throttle, rpm01: kind === 'scooter' ? 0.2 + 0.6 * throttle : 0, skid: t % 7 < 1 ? 0.8 : 0, underArcade: t % 10 < 5, siren: kind === 'police', onGround: t % 13 > 0.5 }
      : { mode: 'foot', underArcade: t % 10 < 5 },
  );
}

describe('audio engine on a strict fake WebAudio context', () => {
  it('creates the context lazily in resume() and reports running', async () => {
    const { ctx, a } = setup();
    expect(a.state).toBe('suspended');
    expect(ctx.created).toBe(1); // only the destination so far
    await a.resume();
    expect(a.state).toBe('running');
    expect(ctx.count('Convolver')).toBe(1);
    expect(ctx.count('Compressor')).toBe(1);
    a.dispose();
    expect(a.state).toBe('closed');
    expect(ctx.state).toBe('closed');
  });

  it('M1-AUD-003: ambience layers follow AudioFrame.ambience (crowd, market, temple, cicadas, rain)', async () => {
    const { ctx, a } = setup(21);
    await a.resume();
    const quiet = makeFrame({ clock: { hours: 14 } });
    drive(a, ctx, 6, () => quiet);
    const off = a.debugInfo().layers;
    const busy = makeFrame({ clock: { hours: 14 }, weather: { rain: 1, wind: 0.3 }, ambience: { traffic: 0.8, crowd: 1, market: 1, temple: 1, cicadas: 1 } });
    drive(a, ctx, 6, () => busy);
    const on = a.debugInfo().layers;
    drive(a, ctx, 8, () => quiet);
    const back = a.debugInfo().layers;
    const names = ['crowd', 'market', 'temple', 'cicadas', 'rain'];
    console.log(`[aud003] ${names.map((n) => `${n} ${off[n]}→${on[n]}→${back[n]}`).join(' | ')}`);
    for (const n of names) {
      expect(on[n], n).toBeGreaterThan(off[n] + 0.3);
      expect(back[n], n).toBeLessThan(on[n] - 0.3);
    }
    expect(ctx.warnings).toEqual([]);
    a.dispose();
  });

  it('M1-AUD-004: every AudioEventType is synthesized (creates sound nodes)', async () => {
    const { ctx, a } = setup(22);
    await a.resume();
    drive(a, ctx, 1, () => makeFrame());
    const silent: string[] = [];
    for (const type of EVENT_TYPES) {
      const before = ctx.created;
      a.trigger({ type, x: 4, y: 0, z: -3, intensity: 0.8, variant: 1 });
      if (ctx.created <= before) silent.push(type);
      drive(a, ctx, 3.5, () => makeFrame()); // let it finish: stingers are voice-limited (2 at a time) by design
    }
    console.log(`[aud004] event types=${EVENT_TYPES.length} silent=${silent.join(',') || 'none'}`);
    expect(EVENT_TYPES.length).toBeGreaterThanOrEqual(20);
    expect(silent).toEqual([]);
    a.dispose();
  });

  it('runs a long busy city session with every system and event without errors or range warnings', async () => {
    const { ctx, a } = setup(11);
    a.setVolumes({ master: 0.8, music: 0.6 });
    await a.resume();
    a.setRadio(0);
    a.setGarbageTruck(900, 'elise');
    const kinds: (VehicleSoundKind | null)[] = ['scooter', 'car', 'taxi', 'bus', 'police', 'garbageTruck', null];
    let k = 0;
    for (let seg = 0; seg < kinds.length; seg++) {
      const kind = kinds[seg];
      if (seg === 3) {
        a.setRadio(1);
        a.setGarbageTruck(900, 'prayer');
      }
      drive(a, ctx, 9, (t) => busyFrame(t, kind));
      // fire every event type, alternating positional / non-positional
      for (const type of EVENT_TYPES) {
        const positional = (k++ & 1) === 0;
        a.trigger(positional ? { type, x: 8, y: 0, z: -5, intensity: 0.8, variant: k } : { type, intensity: 0.5, variant: k });
        ctx.advance(0.02);
      }
    }
    expect(ctx.warnings).toEqual([]);
    const info = a.debugInfo();
    expect(info.state).toBe('running');
    expect(info.oneShots).toBeLessThanOrEqual(160);
    a.dispose();
  });

  it('voices nearby traffic positionally, with sirens for police and the garbage truck positioned', async () => {
    const { ctx, a } = setup(3);
    await a.resume();
    a.setGarbageTruck(900, 'prayer');
    drive(a, ctx, 3, (t) => busyFrame(t, 'scooter'));
    const info = a.debugInfo();
    expect(info.aiVoices.length).toBeGreaterThanOrEqual(8);
    expect(info.aiVoices.length).toBeLessThanOrEqual(12);
    expect(info.sirens.length).toBe(1);
    expect(info.garbageTruck.sourceId).toBe(900);
    expect(info.garbageTruck.distance).toBeGreaterThan(0);
    expect(info.playerEngine.kind).toBe('scooter');
    expect(info.layers.swarm).toBeGreaterThan(0.5);
    a.dispose();
  });

  it('never voices the player vehicle twice when vehicleId is given', async () => {
    const { ctx, a } = setup(4);
    await a.resume();
    const own = { id: 5, kind: 'car' as const, x: 0.3, y: 0, z: 0.2, speed: 10, throttle: 0.5 };
    drive(a, ctx, 1, () => makeFrame({ sources: [own] }, { mode: 'vehicle', vehicleKind: 'car', speed: 10, throttle: 0.5, vehicleId: 5 }));
    expect(a.debugInfo().aiVoices).toEqual([]);
    a.dispose();
  });

  it('implies gear shifts for cars and reports rpm/gear', async () => {
    const { ctx, a } = setup(5);
    await a.resume();
    let speed = 0;
    const gears = new Set<number>();
    drive(a, ctx, 14, () => {
      speed = Math.min(38, speed + 2.4 / 30);
      gears.add(a.debugInfo().playerEngine.gear);
      return makeFrame({}, { mode: 'vehicle', vehicleKind: 'car', speed, throttle: 1 });
    });
    expect(Math.max(...gears)).toBeGreaterThanOrEqual(4);
    expect(a.debugInfo().playerEngine.rpm).toBeGreaterThan(1000);
    a.dispose();
  });

  it('schedules radio notes only while the player is in a vehicle', async () => {
    const { ctx, a } = setup(6);
    await a.resume();
    a.setRadio(1);
    drive(a, ctx, 1, () => makeFrame());
    const footStart = ctx.count('Oscillator');
    drive(a, ctx, 8, () => makeFrame());
    const onFoot = ctx.count('Oscillator') - footStart;
    expect(a.debugInfo().radio.audible).toBe(false);
    const carStart = ctx.count('Oscillator');
    drive(a, ctx, 8, () => makeFrame({}, { mode: 'vehicle', vehicleKind: 'taxi', speed: 8, throttle: 0.3 }));
    const inCar = ctx.count('Oscillator') - carStart;
    const info = a.debugInfo().radio;
    expect(info.audible).toBe(true);
    expect(info.station).toBe(1);
    expect(info.bpm).toBeGreaterThan(0);
    expect(onFoot).toBeLessThan(10);
    expect(inCar).toBeGreaterThan(100);
    a.setRadio(null);
    drive(a, ctx, 1, () => makeFrame({}, { mode: 'vehicle', vehicleKind: 'taxi' }));
    expect(a.debugInfo().radio.station).toBeNull();
    a.dispose();
  });

  it('ducks the music under mission stingers and recovers', async () => {
    const { ctx, a } = setup(8);
    await a.resume();
    a.setRadio(0);
    drive(a, ctx, 1, () => makeFrame({}, { mode: 'vehicle', vehicleKind: 'car' }));
    expect(a.debugInfo().duck).toBeCloseTo(1, 3);
    a.trigger({ type: 'mission_complete' });
    drive(a, ctx, 0.5, () => makeFrame({}, { mode: 'vehicle', vehicleKind: 'car' }));
    expect(a.debugInfo().duck).toBeLessThan(0.3);
    drive(a, ctx, 6, () => makeFrame({}, { mode: 'vehicle', vehicleKind: 'car' }));
    expect(a.debugInfo().duck).toBeGreaterThan(0.95);
    a.dispose();
  });

  it('releases every one-shot (no node leaks) and stops idle beds', async () => {
    const { ctx, a } = setup(9);
    await a.resume();
    drive(a, ctx, 2, () => makeFrame());
    const baseline = ctx.live.size;
    drive(a, ctx, 6, (t) => busyFrame(t, null));
    for (let i = 0; i < 3; i++) for (const type of EVENT_TYPES) a.trigger({ type, x: 4, z: 4, variant: i });
    for (const type of EVENT_TYPES) a.trigger({ type });
    expect(a.debugInfo().oneShots).toBeGreaterThan(10);
    // quiet street: beds fade and tear down, all one-shots end
    drive(a, ctx, 40, () => makeFrame());
    expect(a.debugInfo().oneShots).toBe(0);
    expect(ctx.live.size).toBeLessThanOrEqual(baseline + 2);
    expect(ctx.warnings).toEqual([]);
    a.dispose();
  });

  it('limits concurrent one-shots under event spam', async () => {
    const { ctx, a } = setup(10);
    await a.resume();
    for (let i = 0; i < 400; i++) a.trigger({ type: (['footstep', 'horn', 'crash', 'firecracker'] as AudioEventType[])[i % 4], x: 2, z: 2 });
    expect(a.debugInfo().oneShots).toBeLessThanOrEqual(6 + 6 + 4 + 2);
    ctx.advance(0.1);
    a.dispose();
  });

  it('keeps per-frame automation traffic bounded (main-thread cost)', async () => {
    const { ctx, a } = setup(12);
    await a.resume();
    a.setRadio(0);
    drive(a, ctx, 5, (t) => busyFrame(t, 'scooter'));
    const before = ctx.paramEvents;
    const frames = 300;
    drive(a, ctx, frames / 60, (t) => busyFrame(t, 'scooter'), 1 / 60);
    const perFrame = (ctx.paramEvents - before) / frames;
    expect(perFrame).toBeLessThan(400);
    a.dispose();
  });

  it('pauses world sound but keeps UI, and survives volume edge cases', async () => {
    const { ctx, a } = setup(13);
    await a.resume();
    a.setPaused(true);
    a.setVolumes({ master: 0, music: -1, sfx: 5, ambience: Number.NaN });
    drive(a, ctx, 1, (t) => busyFrame(t, 'car'));
    expect(a.debugInfo().radio.audible).toBe(false);
    a.trigger({ type: 'ui_click' });
    a.setPaused(false);
    a.setVolumes({ master: 1 });
    drive(a, ctx, 1, (t) => busyFrame(t, 'car'));
    expect(ctx.warnings).toEqual([]);
    a.dispose();
  });

  it('suspends while the page is hidden and resumes when visible again', async () => {
    const g = globalThis as { document?: unknown };
    const doc = Object.assign(new EventTarget(), { hidden: false });
    g.document = doc;
    try {
      const { ctx, a } = setup(15);
      await a.resume();
      expect(a.state).toBe('running');
      doc.hidden = true;
      doc.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
      expect(ctx.state).toBe('suspended');
      a.update(makeFrame());
      doc.hidden = false;
      doc.dispatchEvent(new Event('visibilitychange'));
      await Promise.resolve();
      expect(a.state).toBe('running');
      a.dispose();
      doc.hidden = true;
      doc.dispatchEvent(new Event('visibilitychange'));
      expect(ctx.state).toBe('closed');
    } finally {
      delete g.document;
    }
  });

  it('tolerates junk in frames (NaN, missing sources, unknown kinds)', async () => {
    const { ctx, a } = setup(14);
    await a.resume();
    const junk = makeFrame(
      { dt: Number.NaN, sources: [{ id: 1, kind: 'ufo' as VehicleSoundKind, x: 1, y: 0, z: 1, speed: 3, throttle: 1 }, { id: 2, kind: 'car', x: Number.NaN, y: 0, z: 0, speed: 1, throttle: 0 }] },
      { mode: 'vehicle', vehicleKind: 'scooter', speed: Number.NaN, throttle: Number.POSITIVE_INFINITY, rpm01: -3, skid: Number.NaN },
    );
    drive(a, ctx, 1, () => junk);
    const partial = makeFrame() as Partial<AudioFrame>;
    delete partial.ambience;
    delete partial.weather;
    delete partial.clock;
    drive(a, ctx, 1, () => partial as AudioFrame);
    a.trigger({ type: 'horn', x: Number.NaN, z: 3 });
    a.trigger({ type: 'crash', intensity: Number.NaN, variant: -7.5 });
    a.trigger({ type: 'nope' as AudioEventType });
    expect(ctx.warnings).toEqual([]);
    a.dispose();
  });
});
