import {
  ActionStateId,
  getSeatedPorts,
  isCaptureState,
  type PortIndex,
  type Replay,
} from "@hopskipnfall/rmgr";
import { isJigglypuffCharacter } from "./characterSpecials.js";
import { isHitstunState } from "./edgeGuard.js";
import { romRegion } from "./matchFormat.js";
import { isMissedZCancelState, NeutralMoveId } from "./neutralMoves.js";
import { perReplay } from "./perReplay.js";

export type AerialMoveId = Extract<
  NeutralMoveId,
  "nair" | "fair" | "bair" | "uair" | "dair"
>;

/**
 * How a landing in the middle of an aerial went:
 * - "z-cancelled": the aerial had landing lag at that moment, and the player skipped it.
 * - "missed": they were stuck in the aerial's landing animation.
 * - "edge-cancelled": the landing animation began, but they slid off the edge out of it.
 * - "no-lag": the aerial had no landing lag at that moment, so there was nothing to cancel.
 */
export const AerialLandingOutcome = {
  ZCancelled: "z-cancelled",
  Missed: "missed",
  EdgeCancelled: "edge-cancelled",
  NoLag: "no-lag",
} as const;
export type AerialLandingOutcome =
  (typeof AerialLandingOutcome)[keyof typeof AerialLandingOutcome];

export interface AerialLanding {
  readonly port: PortIndex;
  readonly move: AerialMoveId;
  /** The frame they landed. */
  readonly frameIndex: number;
  /** The last frame of the landing animation, if one began; else `frameIndex`. */
  readonly endFrameIndex: number;
  readonly outcome: AerialLandingOutcome;
  /** Frames spent in the aerial's landing animation. 0 if it never began. */
  readonly lagFrames: number;
  /**
   * Whether the Z-cancel rate counts it: only "z-cancelled" and "missed", and never
   * Jigglypuff's down air, which players leave uncancelled on purpose for its landing hit.
   */
  readonly countsForZCancelRate: boolean;
}

/** Animation frames [from, to) in which landing causes lag. An aerial left out never does. */
type LagWindows = Partial<Record<AerialMoveId, readonly [number, number]>>;

// From the game: each aerial's script turns its landing lag on and off (motion flag 1), and
// ftCommonAttackAirProcMap reads that flag when the fighter lands.
const MARIO: LagWindows = {
  nair: [3, 37],
  fair: [11, 27],
  bair: [10, 20],
  uair: [2, 12],
  dair: [10, 33],
};
const FOX: LagWindows = {
  nair: [4, 32],
  fair: [6, 24],
  bair: [4, 28],
  uair: [6, 14],
  dair: [4, 24],
};
const DONKEY_KONG: LagWindows = {
  nair: [4, 30],
  fair: [20, 36],
  bair: [8, 36],
  uair: [3, 21],
  dair: [6, 30],
};
const SAMUS: LagWindows = {
  nair: [4, 28],
  fair: [5, 28],
  bair: [5, 17],
  uair: [6, 20],
  dair: [4, 13],
};
const LUIGI: LagWindows = {
  nair: [3, 37],
  fair: [11, 27],
  bair: [10, 20],
  uair: [2, 12],
  dair: [10, 33],
};
const LINK: LagWindows = {
  nair: [4, 30],
  fair: [0, 35],
  bair: [0, 27],
  uair: [5, 59],
  dair: [5, 65],
};
const YOSHI: LagWindows = {
  nair: [5, 39],
  fair: [11, 31],
  bair: [10, 20],
  uair: [9, 11],
  dair: [4, 32],
};
const FALCON: LagWindows = {
  nair: [4, 28],
  fair: [7, 29],
  bair: [7, 29],
  uair: [0, 19],
  dair: [7, 25],
};
const KIRBY: LagWindows = {
  nair: [3, 31],
  fair: [8, 29],
  bair: [6, 26],
  uair: [10, 46],
  dair: [4, 33],
};
const PIKACHU: LagWindows = {
  nair: [3, 29],
  fair: [7, 27],
  bair: [10, 22],
  dair: [0, 26],
};
const JIGGLYPUFF: LagWindows = {
  nair: [6, 34],
  fair: [8, 24],
  bair: [8, 28],
  uair: [8, 17],
  dair: [4, 33],
};
const NESS: LagWindows = { nair: [5, 43], fair: [10, 27], bair: [10, 20] };

/**
 * By character id. The Japanese versions of Link and Kirby time their aerials differently and are
 * left out until those timings are checked against real landings.
 */
const LAG_WINDOWS = new Map<number, LagWindows>([
  [0x00, MARIO],
  [0x2a, MARIO], // Japanese
  [0x01, FOX],
  [0x29, FOX], // Japanese
  [0x02, DONKEY_KONG],
  [0x2c, DONKEY_KONG], // Japanese
  [0x03, SAMUS],
  [0x24, SAMUS], // Japanese
  [0x04, LUIGI],
  [0x2b, LUIGI], // Japanese
  [0x05, LINK],
  [0x06, YOSHI],
  [0x31, YOSHI], // Japanese
  [0x07, FALCON],
  [0x28, FALCON], // Japanese
  [0x08, KIRBY],
  [0x09, PIKACHU],
  [0x32, PIKACHU], // Japanese
  [0x0a, JIGGLYPUFF],
  [0x2e, JIGGLYPUFF], // Japanese
  [0x0b, NESS],
  [0x25, NESS], // Japanese
]);
const CHAR_LINK = 0x05;
const CHAR_KIRBY = 0x08;

/** Remix's Z-cancel setting: the values under which it is still a timed press. */
const TIMED_Z_CANCEL_SETTINGS = new Set([
  0, // Default
  2, // Melee (7 frames)
]);

/**
 * The script applies its commands this many frames ahead of the recorded frame counter. Fitted
 * to 29,058 landings: with it the windows explain 1,343 of the 1,362 that had landing lag.
 */
const SCRIPT_LEAD_FRAMES = 2;

const AERIAL_MOVES: Readonly<Record<number, AerialMoveId>> = {
  [ActionStateId.Nair]: NeutralMoveId.Nair,
  [ActionStateId.Fair]: NeutralMoveId.Fair,
  [ActionStateId.Bair]: NeutralMoveId.Bair,
  [ActionStateId.Uair]: NeutralMoveId.Uair,
  [ActionStateId.Dair]: NeutralMoveId.Dair,
};

/** Where the game puts a fighter who lands an aerial without its landing lag. */
const PLAIN_LANDING_STATES = new Set<number>([
  ActionStateId.Idle,
  ActionStateId.LandingLight,
  ActionStateId.LandingHeavy,
]);

/** Whether the match's settings leave Z-cancelling to the player's timing. */
export function hasTimedZCancel(replay: Replay): boolean {
  const setting = replay.matchSettings?.gameplaySettings?.zCancel ?? 0;
  return TIMED_Z_CANCEL_SETTINGS.has(setting);
}

function lagWindows(replay: Replay, port: PortIndex): LagWindows | undefined {
  const id = replay.matchSettings?.characterId[port] ?? -1;
  if (romRegion(replay) === "J" && (id === CHAR_LINK || id === CHAR_KIRBY)) {
    return undefined;
  }
  return LAG_WINDOWS.get(id);
}

/** Whether the landing-lag timings of this port's fighter are known. */
export function supportsAerialLandings(
  replay: Replay,
  port: PortIndex,
): boolean {
  return lagWindows(replay, port) !== undefined;
}

/**
 * Every landing in the middle of an aerial, in 1v1 matches, for the fighters
 * `supportsAerialLandings` covers. Empty when the settings change how Z-cancelling works.
 */
export const computeAerialLandings = perReplay(
  (replay: Replay): readonly AerialLanding[] => {
    const seated = getSeatedPorts(replay) as PortIndex[];
    if (seated.length !== 2 || !hasTimedZCancel(replay)) return [];
    return seated
      .flatMap((port) => portLandings(replay, port))
      .sort((a, b) => a.frameIndex - b.frameIndex);
  },
);

function portLandings(replay: Replay, port: PortIndex): AerialLanding[] {
  const windows = lagWindows(replay, port);
  if (!windows) return [];
  const landings: AerialLanding[] = [];
  const stateAt = (i: number) => replay.frames[i]?.ports[port]?.state;
  // Hitlag stops the aerial's animation but not the recorded frame counter.
  let frozenFrames = 0;

  for (let i = 1; i < replay.frames.length; i++) {
    const before = stateAt(i - 1);
    const now = stateAt(i);
    const move = before && AERIAL_MOVES[before.actionStateId];
    if (!before || !now || !move) {
      frozenFrames = 0;
      continue;
    }
    if (now.actionStateId === before.actionStateId) {
      if (now.actionFrameCounter < before.actionFrameCounter) {
        frozenFrames = 0;
      } else if (
        now.positionX === before.positionX &&
        now.positionY === before.positionY
      ) {
        frozenFrames++;
      }
      continue;
    }
    const animationFrame =
      before.actionFrameCounter - frozenFrames + SCRIPT_LEAD_FRAMES;
    frozenFrames = 0;

    let outcome: AerialLandingOutcome;
    let endFrameIndex = i;
    let lagFrames = 0;
    if (isMissedZCancelState(now.actionStateId)) {
      while (stateAt(endFrameIndex + 1)?.actionStateId === now.actionStateId) {
        endFrameIndex++;
      }
      lagFrames = endFrameIndex - i + 1;
      const after = stateAt(endFrameIndex + 1);
      const slidOff =
        after !== undefined &&
        !after.grounded &&
        !isHitstunState(after.actionStateId, after.hitstunCounter) &&
        !isCaptureState(after.actionStateId);
      outcome = slidOff
        ? AerialLandingOutcome.EdgeCancelled
        : AerialLandingOutcome.Missed;
    } else if (PLAIN_LANDING_STATES.has(now.actionStateId)) {
      const [from, to] = windows[move] ?? [0, 0];
      outcome =
        animationFrame >= from && animationFrame < to
          ? AerialLandingOutcome.ZCancelled
          : AerialLandingOutcome.NoLag;
    } else {
      continue;
    }
    landings.push({
      port,
      move,
      frameIndex: i,
      endFrameIndex,
      outcome,
      lagFrames,
      countsForZCancelRate:
        (outcome === AerialLandingOutcome.ZCancelled ||
          outcome === AerialLandingOutcome.Missed) &&
        !(
          move === NeutralMoveId.Dair && isJigglypuffCharacter(now.characterId)
        ),
    });
  }
  return landings;
}
