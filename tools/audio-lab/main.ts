// Audio lab: drives the real engine with a fake AudioFrame from sliders, buttons and the keyboard.
// Serve with `npx vite` and open http://127.0.0.1:5173/tools/audio-lab/index.html

import { createAudioEngine, type AudioEventType, type AudioFrame, type AudioSource, type VehicleSoundKind } from '../../src/audio';
import { EVENT_TYPES } from '../../src/audio/sfx/Sfx';
import { CvtModel, ENGINE_SPECS } from '../../src/audio/synth/vehicleModel';

const engine = createAudioEngine({ seed: 20261128 });

const KINDS: VehicleSoundKind[] = ['scooter', 'car', 'taxi', 'bus', 'police', 'garbageTruck'];
const TOP_SPEED: Record<VehicleSoundKind, number> = { scooter: 25, car: 45, taxi: 42, bus: 20, police: 50, garbageTruck: 16 };
const ACCEL: Record<VehicleSoundKind, number> = { scooter: 3.4, car: 3, taxi: 2.8, bus: 1.2, police: 3.6, garbageTruck: 1 };

const s = {
  mode: 'vehicle' as 'foot' | 'vehicle',
  kind: 'scooter' as VehicleSoundKind,
  throttle: 0,
  brake: 0,
  speed: 0,
  physics: true,
  skid: 0,
  onGround: true,
  underArcade: false,
  siren: false,
  hours: 21,
  rain: 0,
  wind: 0.15,
  traffic: 0.6,
  crowd: 0.5,
  market: 0,
  temple: 0,
  cicadas: 0,
  heading: 0,
  aiCount: 10,
  orbit: 1,
  orbitSpeed: 1,
  aiSiren: false,
  truck: 'off' as 'off' | 'elise' | 'prayer',
  truckDist: 60,
  station: 'off' as 'off' | '0' | '1',
  positional: true,
  evDist: 12,
  evAngle: 45,
  intensity: 0.7,
  variant: 0,
  vol: { master: 0.85, music: 0.7, sfx: 0.9, ambience: 0.8, voice: 0.9 },
};

type NumKey = { [K in keyof typeof s]: (typeof s)[K] extends number ? K : never }[keyof typeof s];
type BoolKey = { [K in keyof typeof s]: (typeof s)[K] extends boolean ? K : never }[keyof typeof s];

const keys = { up: false, down: false };
const cvt = new CvtModel(ENGINE_SPECS.scooter.idleRpm, ENGINE_SPECS.scooter.maxRpm);
const refreshers: (() => void)[] = [];

function el<K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}, parent?: HTMLElement): HTMLElementTagNameMap[K] {
  const e = Object.assign(document.createElement(tag), props);
  if (parent) parent.appendChild(e);
  return e;
}

function byId(id: string): HTMLElement {
  const e = document.getElementById(id);
  if (!e) throw new Error(`#${id} missing`);
  return e;
}

const nums = s as unknown as Record<NumKey, number>;
const bools = s as unknown as Record<BoolKey, boolean>;

/** Returns a function that re-syncs the control from `s`. */
function slider(parent: HTMLElement, label: string, key: NumKey, min: number, max: number, step: number, onChange?: () => void): () => void {
  const row = el('div', { className: 'row' }, parent);
  el('label', { textContent: label }, row);
  const input = el('input', { type: 'range', min: String(min), max: String(max), step: String(step) }, row);
  const out = el('output', {}, row);
  const sync = () => {
    input.value = String(nums[key]);
    out.textContent = nums[key].toFixed(step < 1 ? 2 : 0);
  };
  input.addEventListener('input', () => {
    nums[key] = Number(input.value);
    sync();
    onChange?.();
  });
  refreshers.push(sync);
  sync();
  return sync;
}

function volumeSlider(parent: HTMLElement, label: string, key: keyof typeof s.vol): void {
  const row = el('div', { className: 'row' }, parent);
  el('label', { textContent: label }, row);
  const input = el('input', { type: 'range', min: '0', max: '1', step: '0.01', value: String(s.vol[key]) }, row);
  const out = el('output', { textContent: s.vol[key].toFixed(2) }, row);
  input.addEventListener('input', () => {
    s.vol[key] = Number(input.value);
    out.textContent = s.vol[key].toFixed(2);
    engine.setVolumes({ [key]: s.vol[key] });
  });
}

function check(parent: HTMLElement, label: string, key: BoolKey, onChange?: () => void): void {
  const l = el('label', {}, parent);
  const input = el('input', { type: 'checkbox', checked: bools[key] }, l);
  l.append(` ${label}`);
  input.addEventListener('change', () => {
    bools[key] = input.checked;
    onChange?.();
  });
  refreshers.push(() => (input.checked = bools[key]));
}

function select<T extends string>(parent: HTMLElement, label: string, options: readonly T[], get: () => T, set: (v: T) => void): void {
  const row = el('div', { className: 'row' }, parent);
  el('label', { textContent: label }, row);
  const sel = el('select', {}, row);
  for (const o of options) el('option', { value: o, textContent: o }, sel);
  el('output', {}, row);
  sel.value = get();
  sel.addEventListener('change', () => set(sel.value as T));
  refreshers.push(() => (sel.value = get()));
}

function refresh(): void {
  for (const r of refreshers) r();
}

// --- panels ------------------------------------------------------------------------------------------------
const player = byId('player');
select(player, 'mode', ['foot', 'vehicle'] as const, () => s.mode, (v) => (s.mode = v));
select(player, 'vehicle', KINDS, () => s.kind, (v) => {
  s.kind = v;
  s.speed = Math.min(s.speed, TOP_SPEED[v]);
});
slider(player, 'throttle', 'throttle', 0, 1, 0.01);
const syncSpeed = slider(player, 'speed m/s', 'speed', 0, 50, 0.1);
slider(player, 'skid', 'skid', 0, 1, 0.01);
const pc = el('div', { className: 'checks' }, player);
check(pc, 'auto physics', 'physics');
check(pc, 'on ground', 'onGround');
check(pc, '騎樓 arcade', 'underArcade');
check(pc, 'police siren', 'siren');
const rpmMeter = el('div', { className: 'meter' }, player);
const rpmBar = el('i', {}, rpmMeter);

const world = byId('world');
slider(world, 'hours', 'hours', 0, 24, 0.25);
slider(world, 'rain', 'rain', 0, 1, 0.01);
slider(world, 'wind', 'wind', 0, 1, 0.01);
slider(world, 'traffic', 'traffic', 0, 1, 0.01);
slider(world, 'crowd', 'crowd', 0, 1, 0.01);
slider(world, 'market', 'market', 0, 1, 0.01);
slider(world, 'temple', 'temple', 0, 1, 0.01);
slider(world, 'cicadas', 'cicadas', 0, 1, 0.01);
slider(world, 'heading', 'heading', -3.14, 3.14, 0.01);

const PRESETS: Record<string, Partial<typeof s>> = {
  '西門町 雨夜 21:00': { hours: 21, rain: 0.6, wind: 0.2, traffic: 0.75, crowd: 0.9, market: 0, temple: 0, cicadas: 0, underArcade: true },
  '廣華夜市': { hours: 20, rain: 0, wind: 0.1, traffic: 0.3, crowd: 1, market: 1, temple: 0.1, cicadas: 0 },
  '艋舺龍福寺 清晨': { hours: 6, rain: 0, wind: 0.1, traffic: 0.25, crowd: 0.3, market: 0, temple: 1, cicadas: 0.2 },
  '夏日午後 蟬鳴': { hours: 14, rain: 0, wind: 0.2, traffic: 0.5, crowd: 0.3, market: 0, temple: 0, cicadas: 1 },
  '午後雷陣雨': { hours: 16, rain: 1, wind: 0.6, traffic: 0.6, crowd: 0.2, market: 0, temple: 0, cicadas: 0 },
  '尖峰機車潮': { hours: 8, rain: 0, wind: 0.1, traffic: 1, crowd: 0.6, market: 0, temple: 0, cicadas: 0.3, aiCount: 24, orbit: 0.6 },
};
const presets = byId('presets');
for (const [name, p] of Object.entries(PRESETS)) {
  el('button', { textContent: name, onclick: () => { Object.assign(s, p); refresh(); } }, presets);
}

const traffic = byId('traffic');
slider(traffic, 'AI vehicles', 'aiCount', 0, 24, 1);
slider(traffic, 'orbit scale', 'orbit', 0.3, 3, 0.01);
slider(traffic, 'orbit speed', 'orbitSpeed', 0, 3, 0.01);
const tc = el('div', { className: 'checks' }, traffic);
check(tc, 'AI police siren', 'aiSiren');
select(traffic, 'garbage truck', ['off', 'elise', 'prayer'] as const, () => s.truck, (v) => {
  s.truck = v;
  engine.setGarbageTruck(v === 'off' ? null : 900, v === 'prayer' ? 'prayer' : 'elise');
});
slider(traffic, 'truck dist', 'truckDist', 3, 200, 1);

const radio = byId('radio');
const stationNames = engine.stations().map((st) => `${st.id} ${st.names?.['zh-TW'] ?? st.nameKey} ${st.freq}`);
select(radio, 'station', ['off', '0', '1'] as const, () => s.station, (v) => {
  s.station = v;
  engine.setRadio(v === 'off' ? null : Number(v));
});
el('div', { textContent: stationNames.join(' · '), className: 'hint' }, radio);
volumeSlider(radio, 'master', 'master');
volumeSlider(radio, 'music', 'music');
volumeSlider(radio, 'sfx', 'sfx');
volumeSlider(radio, 'ambience', 'ambience');
volumeSlider(radio, 'voice', 'voice');

const evp = byId('eventsPanel');
const ec = el('div', { className: 'checks' }, evp);
check(ec, 'positional', 'positional');
slider(evp, 'distance', 'evDist', 1, 300, 1);
slider(evp, 'bearing °', 'evAngle', -180, 180, 1);
slider(evp, 'intensity', 'intensity', 0, 1, 0.01);
slider(evp, 'variant', 'variant', 0, 15, 1);
const events = byId('events');
for (const type of EVENT_TYPES) el('button', { textContent: type, onclick: () => fire(type) }, events);

// --- simulation -------------------------------------------------------------------------------------------
function fire(type: AudioEventType): void {
  const h = s.heading;
  const a = (s.evAngle * Math.PI) / 180;
  const fwd = [Math.sin(h), Math.cos(h)];
  const right = [-Math.cos(h), Math.sin(h)];
  const along = Math.cos(a) * s.evDist;
  const side = Math.sin(a) * s.evDist;
  const pos = s.positional ? { x: fwd[0] * along + right[0] * side, y: 1, z: fwd[1] * along + right[1] * side } : {};
  engine.trigger({ type, intensity: s.intensity, variant: s.variant, ...pos });
}

const AI_KINDS: VehicleSoundKind[] = ['scooter', 'scooter', 'car', 'scooter', 'taxi', 'bus', 'scooter', 'police', 'car', 'scooter', 'scooter', 'car'];

function sources(t: number): AudioSource[] {
  const out: AudioSource[] = [];
  for (let i = 0; i < s.aiCount; i++) {
    const r = (6 + i * 4) * s.orbit;
    const w = (0.3 + (i % 5) * 0.12) * s.orbitSpeed * (i % 2 ? 1 : -1);
    const ang = t * w + i * 1.3;
    const kind = AI_KINDS[i % AI_KINDS.length];
    out.push({
      id: 100 + i, kind, x: Math.cos(ang) * r, y: 0, z: Math.sin(ang) * r,
      speed: Math.abs(r * w), throttle: 0.5 + 0.5 * Math.sin(t * 0.8 + i), siren: kind === 'police' && s.aiSiren,
    });
  }
  if (s.truck !== 'off') {
    const ang = 0.6;
    out.push({ id: 900, kind: 'garbageTruck', x: Math.cos(ang) * s.truckDist, y: 0, z: Math.sin(ang) * s.truckDist, speed: 3, throttle: 0.3 });
  }
  return out.sort((p, q) => Math.hypot(p.x, p.z) - Math.hypot(q.x, q.z));
}

let last = performance.now();
let simT = 0;
function frame(nowMs: number): void {
  const dt = Math.min(0.1, (nowMs - last) / 1000);
  last = nowMs;
  simT += dt;
  const thr = keys.up ? 1 : s.throttle;
  const brake = keys.down ? 1 : 0;
  if (s.physics && s.mode === 'vehicle') {
    const top = TOP_SPEED[s.kind];
    const acc = thr * ACCEL[s.kind] * (1 - s.speed / (top * 1.05)) - brake * 7 - (s.speed > 0 ? 0.35 + 0.012 * s.speed : 0);
    s.speed = Math.max(0, Math.min(top, s.speed + acc * dt));
  }
  const cvtRpm = cvt.update(s.speed, thr, dt);
  const spec = ENGINE_SPECS.scooter;
  const rpm01 = s.kind === 'scooter' ? (cvtRpm - spec.idleRpm) / (spec.maxRpm - spec.idleRpm) : 0;
  rpmBar.style.width = `${Math.round(Math.max(0, Math.min(1, s.kind === 'scooter' ? rpm01 : thr)) * 100)}%`;
  const skid = brake > 0 && s.speed > 8 ? Math.max(s.skid, 0.6) : s.skid;
  const f: AudioFrame = {
    dt,
    listener: { x: 0, y: 1.6, z: 0, heading: s.heading },
    player: {
      mode: s.mode, vehicleKind: s.mode === 'vehicle' ? s.kind : null, speed: s.mode === 'vehicle' ? s.speed : 0,
      throttle: thr, rpm01, onGround: s.onGround, skid, underArcade: s.underArcade, siren: s.siren,
    },
    clock: { hours: s.hours },
    weather: { rain: s.rain, wind: s.wind },
    ambience: { traffic: s.traffic, crowd: s.crowd, market: s.market, temple: s.temple, cicadas: s.cicadas },
    sources: sources(simT),
  };
  engine.update(f);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

const stateEl = byId('state');
const debugOut = byId('debugOut');
setInterval(() => {
  stateEl.textContent = engine.state;
  stateEl.className = `state ${engine.state}`;
  const info = engine.debugInfo?.();
  debugOut.textContent = `speed ${s.speed.toFixed(1)} m/s (${(s.speed * 3.6).toFixed(0)} km/h)\n${JSON.stringify(info, null, 1)}`;
  syncSpeed();
}, 250);

byId('start').addEventListener('click', () => {
  void engine.resume();
});

const KEY_UP = new Set(['KeyW', 'ArrowUp']);
const KEY_DOWN = new Set(['KeyS', 'ArrowDown']);
window.addEventListener('keydown', (e) => {
  if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
  void engine.resume();
  if (KEY_UP.has(e.code)) keys.up = true;
  else if (KEY_DOWN.has(e.code)) keys.down = true;
  else if (e.code === 'KeyH' && !e.repeat) engine.trigger({ type: 'horn', intensity: 0.6, variant: s.variant });
  else if (e.code === 'KeyE' && !e.repeat) {
    s.mode = s.mode === 'vehicle' ? 'foot' : 'vehicle';
    engine.trigger({ type: 'door', variant: s.mode === 'vehicle' ? 0 : 1 });
    refresh();
  } else if (e.code === 'KeyR' && !e.repeat) {
    s.station = s.station === 'off' ? '0' : s.station === '0' ? '1' : 'off';
    engine.setRadio(s.station === 'off' ? null : Number(s.station));
    refresh();
  }
});
window.addEventListener('keyup', (e) => {
  if (KEY_UP.has(e.code)) keys.up = false;
  else if (KEY_DOWN.has(e.code)) keys.down = false;
});
