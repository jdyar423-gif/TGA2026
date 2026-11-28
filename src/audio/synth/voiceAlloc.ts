// Pure voice allocation for the positional traffic pool: the nearest sources get voices, a source keeps its
// voice while it stays near the top of the list, and a voice is stolen only from a source that has fallen
// out of the wanted window AND is clearly farther than the newcomer (so two cars at almost the same
// distance never swap a voice back and forth every frame).

export interface AllocCandidate {
  id: number;
  d: number;   // distance to the listener (candidates sorted nearest first)
}

export class VoiceAllocator {
  /** Source id per voice (-1 = free). */
  readonly ids: number[];
  private readonly result: number[];

  constructor(readonly size: number, readonly keepSlack = 3, readonly stealMargin = 4) {
    this.ids = new Array<number>(size).fill(-1);
    this.result = new Array<number>(size).fill(-1);
  }

  /**
   * Returns, per voice, the index into `cands` it should play (-1 = silent).
   * `cands` must be sorted by distance. The returned array is reused between calls.
   */
  assign(cands: readonly AllocCandidate[], maxDist: number): readonly number[] {
    const size = this.size;
    const res = this.result;
    const keepN = Math.min(cands.length, size + this.keepSlack);
    const wantN = Math.min(cands.length, size);
    res.fill(-1);
    // 1. keep voices whose source is still within the keep window
    for (let v = 0; v < size; v++) {
      const id = this.ids[v];
      if (id < 0) continue;
      let found = -1;
      for (let i = 0; i < keepN; i++) {
        if (cands[i].id === id) {
          found = i;
          break;
        }
      }
      if (found >= 0 && cands[found].d <= maxDist * 1.1) res[v] = found;
      else this.ids[v] = -1;
    }
    // 2. give free (or stealable) voices to the nearest unvoiced candidates
    for (let i = 0; i < wantN; i++) {
      if (cands[i].d > maxDist) break;
      if (res.indexOf(i) >= 0) continue;
      let v = this.ids.indexOf(-1);
      if (v < 0) {
        let worst = -1;
        for (let k = 0; k < size; k++) if (res[k] >= wantN && (worst < 0 || res[k] > res[worst])) worst = k;
        if (worst < 0 || cands[res[worst]].d - cands[i].d < this.stealMargin) continue;
        v = worst;
      }
      this.ids[v] = cands[i].id;
      res[v] = i;
    }
    return res;
  }

  release(voice: number): void {
    this.ids[voice] = -1;
  }
}
