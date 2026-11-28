// Event dispatcher: one handler per AudioEventType (a Record, so the compiler enforces full coverage).

import type { AudioEnv } from '../env';
import type { AudioEvent, AudioEventType } from '../types';
import { missionComplete, missionFail, missionStart } from './stingers';
import { templeBell, templeDrum } from './temple';
import {
  cash, checkpoint, clawDrop, clawMove, clawWin, deliver, message, phoneBuzz, pickup, uiBack, uiClick, uiOpen, wantedDown, wantedUp,
} from './ui';
import { brake, crash, door, horn, sirenStart } from './vehicle';
import { firecracker, footstep, mrtChime, pedShout, storeChime, thunder } from './world';

type Handler = (env: AudioEnv, ev: AudioEvent, now: number) => void;

export const SFX_HANDLERS: Readonly<Record<AudioEventType, Handler>> = {
  horn,
  crash,
  brake,
  door,
  pickup,
  cash,
  deliver,
  ui_click: uiClick,
  ui_open: uiOpen,
  ui_back: uiBack,
  phone_buzz: phoneBuzz,
  message,
  mrt_chime: mrtChime,
  store_chime: storeChime,
  firecracker,
  temple_drum: templeDrum,
  temple_bell: templeBell,
  siren_start: sirenStart,
  wanted_up: wantedUp,
  wanted_down: wantedDown,
  mission_start: missionStart,
  mission_complete: missionComplete,
  mission_fail: missionFail,
  footstep,
  ped_shout: pedShout,
  claw_move: clawMove,
  claw_drop: clawDrop,
  claw_win: clawWin,
  thunder,
  checkpoint,
};

export const EVENT_TYPES: readonly AudioEventType[] = Object.keys(SFX_HANDLERS) as AudioEventType[];

export class Sfx {
  constructor(private readonly env: AudioEnv) {}

  trigger(ev: AudioEvent): void {
    const handler = SFX_HANDLERS[ev.type];
    if (handler) handler(this.env, ev, this.env.ctx.currentTime);
  }
}
