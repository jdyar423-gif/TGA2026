// Strict fake of the WebAudio subset used by src/audio, for Node tests. It validates arguments the way
// browsers do (non-finite values throw, exponential ramps to 0 throw, double start throws, unknown filter
// types throw, custom oscillator type throws), records values outside an AudioParam's nominal range as
// warnings (Chrome logs those to the console), and fires `onended` as simulated time advances so leaks show.

const FLT_MAX = 3.4028234663852886e38;
let nextId = 1;

function num(v: unknown, what: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new TypeError(`${what}: non-finite value ${String(v)}`);
  return v;
}

function time(v: unknown, what: string): number {
  const t = num(v, what);
  if (t < 0) throw new RangeError(`${what}: negative time ${t}`);
  return t;
}

export class FakeParam {
  private v: number;
  events = 0;

  constructor(
    readonly owner: FakeAudioContext,
    readonly name: string,
    readonly defaultValue: number,
    readonly minValue = -FLT_MAX,
    readonly maxValue = FLT_MAX,
  ) {
    this.v = defaultValue;
  }

  private check(x: unknown, what: string): number {
    const v = num(x, `${this.name}.${what}`);
    if (v < this.minValue || v > this.maxValue) this.owner.warnings.push(`${this.name}.${what}(${v}) outside [${this.minValue}, ${this.maxValue}]`);
    return v;
  }

  private bump(): this {
    this.events++;
    this.owner.paramEvents++;
    return this;
  }

  get value(): number {
    return this.v;
  }

  set value(x: number) {
    this.v = this.check(x, 'value');
  }

  setValueAtTime(x: number, t: number): this {
    this.v = this.check(x, 'setValueAtTime');
    time(t, `${this.name}.setValueAtTime`);
    return this.bump();
  }

  linearRampToValueAtTime(x: number, t: number): this {
    this.v = this.check(x, 'linearRampToValueAtTime');
    time(t, `${this.name}.linearRampToValueAtTime`);
    return this.bump();
  }

  exponentialRampToValueAtTime(x: number, t: number): this {
    const v = this.check(x, 'exponentialRampToValueAtTime');
    if (Math.abs(v) < 1.4e-45) throw new RangeError(`${this.name}.exponentialRampToValueAtTime: target must be non-zero`);
    time(t, `${this.name}.exponentialRampToValueAtTime`);
    this.v = v;
    return this.bump();
  }

  setTargetAtTime(x: number, t: number, tc: number): this {
    this.v = this.check(x, 'setTargetAtTime');
    time(t, `${this.name}.setTargetAtTime`);
    const c = num(tc, `${this.name}.setTargetAtTime timeConstant`);
    if (c < 0) throw new RangeError(`${this.name}.setTargetAtTime: negative time constant`);
    return this.bump();
  }

  cancelScheduledValues(t: number): this {
    time(t, `${this.name}.cancelScheduledValues`);
    return this.bump();
  }

  cancelAndHoldAtTime(t: number): this {
    time(t, `${this.name}.cancelAndHoldAtTime`);
    return this.bump();
  }

  setValueCurveAtTime(values: ArrayLike<number>, t: number, d: number): this {
    if (values.length < 2) throw new Error('InvalidStateError: curve too short');
    time(t, `${this.name}.setValueCurveAtTime`);
    if (num(d, 'duration') <= 0) throw new RangeError('duration must be > 0');
    return this.bump();
  }
}

export class FakeNode {
  readonly id = nextId++;
  readonly outputs = new Set<FakeNode | FakeParam>();
  channelCount = 2;
  channelCountMode = 'max';
  channelInterpretation = 'speakers';
  readonly numberOfInputs: number = 1;
  readonly numberOfOutputs: number = 1;

  constructor(readonly context: FakeAudioContext, readonly kind: string) {
    context.created++;
    context.byKind.set(kind, (context.byKind.get(kind) ?? 0) + 1);
  }

  protected param(name: string, def: number, min = -FLT_MAX, max = FLT_MAX): FakeParam {
    return new FakeParam(this.context, `${this.kind}.${name}`, def, min, max);
  }

  connect(dest: unknown): FakeNode | undefined {
    if (dest instanceof FakeNode) {
      if (dest.context !== this.context) throw new Error('InvalidAccessError: nodes from different contexts');
      if (dest.numberOfInputs === 0) throw new Error(`IndexSizeError: ${dest.kind} has no inputs`);
      this.outputs.add(dest);
      return dest;
    }
    if (dest instanceof FakeParam) {
      if (dest.owner !== this.context) throw new Error('InvalidAccessError: param from different context');
      this.outputs.add(dest);
      return undefined;
    }
    throw new TypeError(`${this.kind}.connect: invalid destination`);
  }

  disconnect(dest?: unknown): void {
    if (dest === undefined) {
      this.outputs.clear();
      return;
    }
    if (!this.outputs.delete(dest as FakeNode | FakeParam)) throw new Error(`InvalidAccessError: ${this.kind} is not connected to that destination`);
  }
}

export class FakeSource extends FakeNode {
  onended: ((ev: unknown) => void) | null = null;
  startTime = -1;
  stopTime = Number.POSITIVE_INFINITY;
  ended = false;
  override readonly numberOfInputs: number = 0;

  start(when = 0, offset?: number, _duration?: number): void {
    if (this.startTime >= 0) throw new Error(`InvalidStateError: ${this.kind}.start() called twice`);
    this.startTime = time(when, `${this.kind}.start`);
    if (offset !== undefined && num(offset, `${this.kind}.start offset`) < 0) throw new RangeError('negative offset');
    this.context.live.add(this);
  }

  stop(when = 0): void {
    if (this.startTime < 0) throw new Error(`InvalidStateError: ${this.kind}.stop() before start()`);
    this.stopTime = time(when, `${this.kind}.stop`);
  }
}

export class FakePeriodicWave {
  constructor(readonly context: FakeAudioContext) {}
}

const OSC_TYPES = ['sine', 'square', 'sawtooth', 'triangle'];

export class FakeOscillator extends FakeSource {
  private t = 'sine';
  readonly frequency: FakeParam;
  readonly detune: FakeParam;

  constructor(ctx: FakeAudioContext) {
    super(ctx, 'Oscillator');
    this.frequency = this.param('frequency', 440, -ctx.sampleRate / 2, ctx.sampleRate / 2);
    this.detune = this.param('detune', 0, -153600, 153600);
  }

  get type(): string {
    return this.t;
  }

  set type(v: string) {
    if (v === 'custom') throw new Error('InvalidStateError: use setPeriodicWave() for custom waves');
    if (!OSC_TYPES.includes(v)) throw new TypeError(`bad oscillator type ${v}`);
    this.t = v;
  }

  setPeriodicWave(w: unknown): void {
    if (!(w instanceof FakePeriodicWave)) throw new TypeError('setPeriodicWave: not a PeriodicWave');
    this.t = 'custom';
  }
}

export class FakeBuffer {
  readonly duration: number;
  private readonly data: Float32Array[];

  constructor(readonly numberOfChannels: number, readonly length: number, readonly sampleRate: number) {
    this.duration = length / sampleRate;
    this.data = Array.from({ length: numberOfChannels }, () => new Float32Array(length));
  }

  getChannelData(c: number): Float32Array {
    if (c < 0 || c >= this.numberOfChannels) throw new Error('IndexSizeError: bad channel');
    return this.data[c];
  }

  copyToChannel(src: Float32Array, c: number, offset = 0): void {
    if (c < 0 || c >= this.numberOfChannels) throw new Error('IndexSizeError: bad channel');
    for (let i = 0; i < src.length; i++) {
      const v = src[i];
      if (!Number.isFinite(v)) throw new TypeError(`copyToChannel: non-finite sample at ${i}`);
    }
    this.data[c].set(src.subarray(0, Math.max(0, this.length - offset)), offset);
  }
}

export class FakeBufferSource extends FakeSource {
  private buf: FakeBuffer | null = null;
  loop = false;
  loopStart = 0;
  loopEnd = 0;
  readonly playbackRate: FakeParam;
  readonly detune: FakeParam;

  constructor(ctx: FakeAudioContext) {
    super(ctx, 'BufferSource');
    this.playbackRate = this.param('playbackRate', 1);
    this.detune = this.param('detune', 0);
  }

  get buffer(): FakeBuffer | null {
    return this.buf;
  }

  set buffer(b: FakeBuffer | null) {
    if (this.buf && b) throw new Error('InvalidStateError: buffer can only be set once');
    if (b !== null && !(b instanceof FakeBuffer)) throw new TypeError('not an AudioBuffer');
    this.buf = b;
  }

  override start(when = 0, offset?: number, duration?: number): void {
    super.start(when, offset, duration);
    if (this.buf && offset !== undefined && offset > this.buf.duration) this.context.warnings.push(`BufferSource offset ${offset} beyond buffer`);
  }
}

export class FakeGain extends FakeNode {
  readonly gain: FakeParam;
  constructor(ctx: FakeAudioContext) {
    super(ctx, 'Gain');
    this.gain = this.param('gain', 1);
  }
}

const BIQUAD_TYPES = ['lowpass', 'highpass', 'bandpass', 'lowshelf', 'highshelf', 'peaking', 'notch', 'allpass'];

export class FakeBiquad extends FakeNode {
  private t = 'lowpass';
  readonly frequency: FakeParam;
  readonly Q: FakeParam;
  readonly gain: FakeParam;
  readonly detune: FakeParam;

  constructor(ctx: FakeAudioContext) {
    super(ctx, 'Biquad');
    this.frequency = this.param('frequency', 350, 0, ctx.sampleRate / 2);
    this.Q = this.param('Q', 1);
    this.gain = this.param('gain', 0, -FLT_MAX, 1541);
    this.detune = this.param('detune', 0, -153600, 153600);
  }

  get type(): string {
    return this.t;
  }

  set type(v: string) {
    if (!BIQUAD_TYPES.includes(v)) throw new TypeError(`bad biquad type ${v}`);
    this.t = v;
  }
}

export class FakePanner extends FakeNode {
  private pm = 'equalpower';
  private dm = 'inverse';
  private ref = 1;
  private max = 10000;
  private roll = 1;
  coneInnerAngle = 360;
  coneOuterAngle = 360;
  coneOuterGain = 0;
  readonly positionX: FakeParam;
  readonly positionY: FakeParam;
  readonly positionZ: FakeParam;
  readonly orientationX: FakeParam;
  readonly orientationY: FakeParam;
  readonly orientationZ: FakeParam;

  constructor(ctx: FakeAudioContext) {
    super(ctx, 'Panner');
    this.positionX = this.param('positionX', 0);
    this.positionY = this.param('positionY', 0);
    this.positionZ = this.param('positionZ', 0);
    this.orientationX = this.param('orientationX', 1);
    this.orientationY = this.param('orientationY', 0);
    this.orientationZ = this.param('orientationZ', 0);
  }

  get panningModel(): string {
    return this.pm;
  }

  set panningModel(v: string) {
    if (v !== 'equalpower' && v !== 'HRTF') throw new TypeError(`bad panningModel ${v}`);
    this.pm = v;
  }

  get distanceModel(): string {
    return this.dm;
  }

  set distanceModel(v: string) {
    if (!['linear', 'inverse', 'exponential'].includes(v)) throw new TypeError(`bad distanceModel ${v}`);
    this.dm = v;
  }

  get refDistance(): number {
    return this.ref;
  }

  set refDistance(v: number) {
    if (num(v, 'refDistance') < 0) throw new RangeError('refDistance < 0');
    this.ref = v;
  }

  get maxDistance(): number {
    return this.max;
  }

  set maxDistance(v: number) {
    if (num(v, 'maxDistance') <= 0) throw new RangeError('maxDistance <= 0');
    this.max = v;
  }

  get rolloffFactor(): number {
    return this.roll;
  }

  set rolloffFactor(v: number) {
    if (num(v, 'rolloffFactor') < 0) throw new RangeError('rolloffFactor < 0');
    this.roll = v;
  }

  setPosition(x: number, y: number, z: number): void {
    num(x, 'x');
    num(y, 'y');
    num(z, 'z');
  }
}

export class FakeStereoPanner extends FakeNode {
  readonly pan: FakeParam;
  constructor(ctx: FakeAudioContext) {
    super(ctx, 'StereoPanner');
    this.pan = this.param('pan', 0, -1, 1);
  }
}

export class FakeWaveShaper extends FakeNode {
  private c: Float32Array | null = null;
  private os = 'none';

  constructor(ctx: FakeAudioContext) {
    super(ctx, 'WaveShaper');
  }

  get curve(): Float32Array | null {
    return this.c;
  }

  set curve(v: Float32Array | null) {
    if (v !== null) {
      if (!(v instanceof Float32Array)) throw new TypeError('curve must be a Float32Array');
      if (v.length < 2) throw new Error('InvalidStateError: curve length < 2');
      for (const x of v) if (!Number.isFinite(x)) throw new TypeError('non-finite curve value');
    }
    this.c = v;
  }

  get oversample(): string {
    return this.os;
  }

  set oversample(v: string) {
    if (!['none', '2x', '4x'].includes(v)) throw new TypeError(`bad oversample ${v}`);
    this.os = v;
  }
}

export class FakeConvolver extends FakeNode {
  private b: FakeBuffer | null = null;
  normalize = true;

  constructor(ctx: FakeAudioContext) {
    super(ctx, 'Convolver');
  }

  get buffer(): FakeBuffer | null {
    return this.b;
  }

  set buffer(v: FakeBuffer | null) {
    if (v) {
      if (![1, 2, 4].includes(v.numberOfChannels)) throw new Error('NotSupportedError: convolver channels');
      if (v.sampleRate !== this.context.sampleRate) throw new Error('NotSupportedError: convolver sample rate');
    }
    this.b = v;
  }
}

export class FakeCompressor extends FakeNode {
  readonly threshold: FakeParam;
  readonly knee: FakeParam;
  readonly ratio: FakeParam;
  readonly attack: FakeParam;
  readonly release: FakeParam;
  reduction = 0;

  constructor(ctx: FakeAudioContext) {
    super(ctx, 'Compressor');
    this.threshold = this.param('threshold', -24, -100, 0);
    this.knee = this.param('knee', 30, 0, 40);
    this.ratio = this.param('ratio', 12, 1, 20);
    this.attack = this.param('attack', 0.003, 0, 1);
    this.release = this.param('release', 0.25, 0, 1);
  }
}

export class FakeListener {
  readonly positionX: FakeParam;
  readonly positionY: FakeParam;
  readonly positionZ: FakeParam;
  readonly forwardX: FakeParam;
  readonly forwardY: FakeParam;
  readonly forwardZ: FakeParam;
  readonly upX: FakeParam;
  readonly upY: FakeParam;
  readonly upZ: FakeParam;

  constructor(ctx: FakeAudioContext) {
    const p = (n: string, d: number) => new FakeParam(ctx, `Listener.${n}`, d);
    this.positionX = p('positionX', 0);
    this.positionY = p('positionY', 0);
    this.positionZ = p('positionZ', 0);
    this.forwardX = p('forwardX', 0);
    this.forwardY = p('forwardY', 0);
    this.forwardZ = p('forwardZ', -1);
    this.upX = p('upX', 0);
    this.upY = p('upY', 1);
    this.upZ = p('upZ', 0);
  }

  setPosition(x: number, y: number, z: number): void {
    num(x, 'x');
    num(y, 'y');
    num(z, 'z');
  }

  setOrientation(...v: number[]): void {
    v.forEach((x, i) => num(x, `orientation[${i}]`));
  }
}

export class FakeAudioContext {
  currentTime = 0;
  state: 'suspended' | 'running' | 'closed' = 'suspended';
  readonly sampleRate: number;
  readonly destination: FakeNode;
  readonly listener: FakeListener;
  created = 0;
  paramEvents = 0;
  readonly byKind = new Map<string, number>();
  readonly warnings: string[] = [];
  readonly live = new Set<FakeSource>();

  constructor(sampleRate = 48000) {
    this.sampleRate = sampleRate;
    this.destination = new FakeNode(this, 'Destination');
    this.listener = new FakeListener(this);
  }

  createGain(): FakeGain { return new FakeGain(this); }
  createOscillator(): FakeOscillator { return new FakeOscillator(this); }
  createBufferSource(): FakeBufferSource { return new FakeBufferSource(this); }
  createBiquadFilter(): FakeBiquad { return new FakeBiquad(this); }
  createPanner(): FakePanner { return new FakePanner(this); }
  createStereoPanner(): FakeStereoPanner { return new FakeStereoPanner(this); }
  createWaveShaper(): FakeWaveShaper { return new FakeWaveShaper(this); }
  createConvolver(): FakeConvolver { return new FakeConvolver(this); }
  createDynamicsCompressor(): FakeCompressor { return new FakeCompressor(this); }

  createBuffer(channels: number, length: number, sampleRate: number): FakeBuffer {
    if (!Number.isInteger(channels) || channels < 1 || channels > 32) throw new Error('NotSupportedError: channels');
    if (!Number.isInteger(length) || length < 1) throw new Error(`NotSupportedError: buffer length ${length}`);
    if (sampleRate < 3000 || sampleRate > 768000) throw new Error('NotSupportedError: sampleRate');
    return new FakeBuffer(channels, length, sampleRate);
  }

  createPeriodicWave(real: ArrayLike<number>, imag: ArrayLike<number>): FakePeriodicWave {
    if (real.length !== imag.length || real.length < 2) throw new Error('IndexSizeError: periodic wave arrays');
    for (let i = 0; i < real.length; i++) {
      if (!Number.isFinite(real[i]) || !Number.isFinite(imag[i])) throw new TypeError('non-finite periodic wave coefficient');
    }
    return new FakePeriodicWave(this);
  }

  resume(): Promise<void> {
    if (this.state === 'closed') return Promise.reject(new Error('InvalidStateError: closed'));
    this.state = 'running';
    return Promise.resolve();
  }

  suspend(): Promise<void> {
    if (this.state !== 'closed') this.state = 'suspended';
    return Promise.resolve();
  }

  close(): Promise<void> {
    this.state = 'closed';
    return Promise.resolve();
  }

  /** Advances simulated time, firing onended for every source whose stop time has passed. */
  advance(seconds: number, step = 0.01): void {
    const end = this.currentTime + seconds;
    while (this.currentTime < end - 1e-9) {
      this.currentTime = Math.min(end, this.currentTime + step);
      for (const s of [...this.live]) {
        if (s.stopTime <= this.currentTime) {
          this.live.delete(s);
          s.ended = true;
          s.onended?.call(s, {});
        }
      }
    }
  }

  count(kind: string): number {
    return this.byKind.get(kind) ?? 0;
  }
}
