import {
  ActionStateId,
  getActionStateName,
  getSeatedPorts,
  isCaptureState,
  isDeadOrRespawningState,
  isLedgeGrabState,
  isShieldStunState,
  type PortIndex,
  type Replay,
  type StateFrame,
} from "@hopskipnfall/rmgr";
import {
  isDonkeyKongLike,
  isLinkLike,
  isNessLike,
  isSamusLike,
} from "./characterSpecials.js";
import { computeCombos } from "./combos.js";
import { isHitstunState } from "./edgeGuard.js";
import { lastStockLossUnrecorded } from "./matchEnd.js";
import { classifyMatchFrames, FrameClassification } from "./matchTimeline.js";
import {
  attributeOpeningMove,
  classifyActionStateToMove,
  NeutralMoveId,
} from "./neutralMoves.js";
import { perReplay } from "./perReplay.js";
import { RecoveryVerdict } from "./recoveryHeuristics.js";
import {
  computeRecoveryVerdictSpans,
  RecoveryVerdictEventKind,
} from "./recoveryVerdicts.js";
import { supportsNeutralAnalysis } from "./stageGeometry.js";

/** Every attack in the log. Throws are attacks of their own, apart from the grab. */
export const AttackMoveId = {
  Jab: "jab",
  DashAttack: "dash-attack",
  Ftilt: "ftilt",
  Utilt: "utilt",
  Dtilt: "dtilt",
  Fsmash: "fsmash",
  Usmash: "usmash",
  Dsmash: "dsmash",
  Nair: "nair",
  Fair: "fair",
  Bair: "bair",
  Uair: "uair",
  Dair: "dair",
  Grab: "grab",
  Fthrow: "fthrow",
  Bthrow: "bthrow",
  SpecialN: "special-n",
  SpecialHi: "special-hi",
  SpecialLw: "special-lw",
  GetupAttack: "getup-attack",
  LedgeAttack: "ledge-attack",
} as const;
export type AttackMoveId = (typeof AttackMoveId)[keyof typeof AttackMoveId];

export const AttackResult = {
  Hit: "hit",
  Shielded: "shielded",
  /** Touched nothing, including when the attacker was hit out of it first. */
  Whiff: "whiff",
} as const;
export type AttackResult = (typeof AttackResult)[keyof typeof AttackResult];

/** What an attack was used for. One attack can have several, or none. */
export const AttackRole = {
  /** Thrown while nobody had the advantage and both players were in play. */
  Neutral: "neutral",
  /** Hit an opponent who was already being comboed, and was not the finisher. */
  Combo: "combo",
  /** Killed outright, or left the opponent unable to get back without help. */
  Finisher: "finisher",
} as const;
export type AttackRole = (typeof AttackRole)[keyof typeof AttackRole];

export const FinishKind = {
  /** They died without ever regaining control. */
  Kill: "kill",
  /** They regained control where neither the stage nor a free ledge could be reached. */
  NoReturn: "no-return",
} as const;
export type FinishKind = (typeof FinishKind)[keyof typeof FinishKind];

/** One attack a player threw. */
export interface Attack {
  readonly port: PortIndex;
  readonly opponentPort: PortIndex;
  readonly move: AttackMoveId;
  /** Indices into `replay.frames`, both inclusive: while the attacker was in the move. */
  readonly startFrameIndex: number;
  readonly endFrameIndex: number;
  /** Whether it began in the air. */
  readonly airborne: boolean;
  /** Between the two players when it began, in world units. */
  readonly distance: number;
  /** Who had the advantage when it began; null in neutral. Absent without neutral analysis. */
  readonly advantagePort?: PortIndex | null;
  readonly result: AttackResult;
  /** Times it connected. A projectile can connect after `endFrameIndex`. */
  readonly hitCount: number;
  readonly firstHitFrameIndex?: number;
  readonly damageDealt: number;
  /** The opponent's damage just before it first hit; before it began, if it never did. */
  readonly opponentDamage: number;
  readonly roles: readonly AttackRole[];
  /** Its place among the attacks of the combo it hit in; the opener is 1. */
  readonly comboPosition?: number;
  /** Only on a finisher. */
  readonly finish?: FinishKind;
  /**
   * The first frame of the death this finisher led to. Only on a finisher whose opponent went on
   * to die without getting back first.
   */
  readonly deathFrameIndex?: number;
}

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type Entry = Mutable<Omit<Attack, "roles">> & { roles: AttackRole[] };

/** How long after an attack ends a hit can still be its melee: trades and landing hitboxes. */
const MELEE_GRACE_FRAMES = 3;
/** How long after a special begins its projectile can still hit. */
const PROJECTILE_LIFETIME_FRAMES = 300;
/** Action states from here on differ by fighter. */
const FIRST_FIGHTER_STATE = 0x0dc;

/** Specials that prepare or defend rather than attack. */
function isNonAttackSpecial(characterId: number, name: string): boolean {
  // Charging a Giant Punch or a Charge Shot, Kirby's copies included.
  if (/^Copy(Donkey|Samus)Special(Air)?N(Start|Loop)$/.test(name)) return true;
  if (isDonkeyKongLike(characterId) || isSamusLike(characterId)) {
    return /^Special(Air)?N(Start|Loop)$/.test(name);
  }
  // PSI Magnet.
  if (isNessLike(characterId)) return /^Special(Air)?Lw/.test(name);
  // Catching the boomerang, or having none to throw.
  return (
    isLinkLike(characterId) && /^Special(Air)?N(Get|Return|Empty)$/.test(name)
  );
}

function attackMove(replay: Replay, state: StateFrame): AttackMoveId | null {
  const { actionStateId, characterId } = state;
  const goodName = replay.header?.goodName;
  const move = classifyActionStateToMove(actionStateId, characterId, goodName);
  if (move === null || move === NeutralMoveId.Projectile) return null;
  if (actionStateId === ActionStateId.ThrowF) return AttackMoveId.Fthrow;
  if (actionStateId === ActionStateId.ThrowB) return AttackMoveId.Bthrow;
  if (move === NeutralMoveId.Grab && actionStateId >= FIRST_FIGHTER_STATE) {
    // Donkey Kong's carry and Kirby's jump are stages of the forward throw.
    const name = getActionStateName(actionStateId, { characterId, goodName });
    return /^Throw(Air)?F/.test(name) ? AttackMoveId.Fthrow : null;
  }
  if (
    (move === NeutralMoveId.SpecialN || move === NeutralMoveId.SpecialLw) &&
    isNonAttackSpecial(
      characterId,
      getActionStateName(actionStateId, { characterId, goodName }),
    )
  ) {
    return null;
  }
  return move;
}

/** Whether a move that is still going has begun again rather than carried on. */
function restarted(
  move: AttackMoveId,
  before: StateFrame,
  now: StateFrame,
): boolean {
  if (
    now.actionStateId !== before.actionStateId ||
    now.actionFrameCounter >= before.actionFrameCounter
  ) {
    return false;
  }
  // A jab string is one attack, and Link's down air restarts itself when it bounces.
  return !(
    move === AttackMoveId.Jab ||
    (move === AttackMoveId.Dair && isLinkLike(now.characterId))
  );
}

/**
 * Every attack thrown in a 1v1 match, with what came of it and what it was used for, sorted by
 * when it began. On stages without neutral analysis nothing has `AttackRole.Neutral`. The
 * specials of fighters only Smash Remix has are not included: their states are not named.
 */
export const computeAttacks = perReplay((replay: Replay): readonly Attack[] => {
  const [first, second] = getSeatedPorts(replay) as PortIndex[];
  if (
    first === undefined ||
    second === undefined ||
    getSeatedPorts(replay).length !== 2
  ) {
    return [];
  }
  const advantage = supportsNeutralAnalysis(replay.matchSettings?.stageId)
    ? classifyMatchFrames(replay, first, second).map((state) =>
        state === FrameClassification.Advantage
          ? first
          : state === FrameClassification.Disadvantage
            ? second
            : null,
      )
    : undefined;
  return [
    ...portAttacks(replay, first, second, advantage),
    ...portAttacks(replay, second, first, advantage),
  ].sort((a, b) => a.startFrameIndex - b.startFrameIndex);
});

function portAttacks(
  replay: Replay,
  port: PortIndex,
  opponentPort: PortIndex,
  advantage: readonly (PortIndex | null)[] | undefined,
): Attack[] {
  const attacks: Entry[] = [];
  const hits: Hit[] = [];
  const stateOf = (p: PortIndex, i: number) =>
    replay.frames[i]?.ports[p]?.state;
  let current: Entry | undefined;

  for (let i = 0; i < replay.frames.length; i++) {
    const now = stateOf(port, i);
    const opponent = stateOf(opponentPort, i);
    if (!now || !opponent) {
      current = undefined;
      continue;
    }
    const move = attackMove(replay, now);
    const before = stateOf(port, i - 1);
    if (move === null) {
      current = undefined;
    } else if (
      current?.move === move &&
      !(before && restarted(move, before, now))
    ) {
      current.endFrameIndex = i;
    } else {
      const advantagePort = advantage?.[i];
      const inPlay = !isDeadOrRespawningState(opponent.actionStateId);
      current = {
        port,
        opponentPort,
        move,
        startFrameIndex: i,
        endFrameIndex: i,
        airborne: !now.grounded,
        distance: Math.round(
          Math.hypot(
            now.positionX - opponent.positionX,
            now.positionY - opponent.positionY,
          ),
        ),
        ...(advantagePort === undefined ? {} : { advantagePort }),
        result: AttackResult.Whiff,
        hitCount: 0,
        damageDealt: 0,
        opponentDamage: opponent.damagePercent,
        roles: advantagePort === null && inPlay ? [AttackRole.Neutral] : [],
      };
      attacks.push(current);
    }

    const opponentBefore = stateOf(opponentPort, i - 1);
    if (!opponentBefore) continue;
    const captured =
      isCaptureState(opponent.actionStateId) &&
      !isCaptureState(opponentBefore.actionStateId);
    const damage = opponent.damagePercent - opponentBefore.damagePercent;
    if (
      captured ||
      damage > 0 ||
      opponent.comboHitCount > opponentBefore.comboHitCount
    ) {
      const attack = attackBehind(replay, attacks, i, captured);
      hits.push({ frameIndex: i, attack });
      if (!attack) continue;
      if (attack.firstHitFrameIndex === undefined) {
        attack.firstHitFrameIndex = i;
        attack.opponentDamage = opponentBefore.damagePercent;
      }
      attack.result = AttackResult.Hit;
      attack.hitCount++;
      attack.damageDealt += Math.max(0, damage);
    } else if (
      isShieldStunState(opponent.actionStateId) &&
      (!isShieldStunState(opponentBefore.actionStateId) ||
        opponent.actionFrameCounter < opponentBefore.actionFrameCounter)
    ) {
      const attack = attackBehind(replay, attacks, i, false);
      if (attack?.result === AttackResult.Whiff) {
        attack.result = AttackResult.Shielded;
      }
    }
  }

  markFinishers(replay, opponentPort, hits);
  markCombos(replay, opponentPort, attacks);
  return attacks;
}

interface Hit {
  readonly frameIndex: number;
  /** Undefined if no attack in the log explains it, such as a thrown item. */
  readonly attack: Entry | undefined;
}

/** The attack that connected on this frame, out of one player's attacks so far. */
function attackBehind(
  replay: Replay,
  attacks: readonly Entry[],
  frameIndex: number,
  captured: boolean,
): Entry | undefined {
  const latest = attacks[attacks.length - 1];
  if (!latest) return undefined;
  const stillOut = (attack: Entry) =>
    frameIndex <= attack.endFrameIndex + MELEE_GRACE_FRAMES;
  if (
    (latest.move === AttackMoveId.Fthrow ||
      latest.move === AttackMoveId.Bthrow) &&
    stillOut(latest)
  ) {
    return latest;
  }
  const source = attributeOpeningMove(
    replay,
    frameIndex,
    latest.port,
    latest.opponentPort,
    captured ? "grab" : "attack",
  );
  if (!source) return undefined;
  const attack = [...attacks].reverse().find((a) => a.move === source.move);
  if (!attack) return undefined;
  const reaches = source.projectileKind
    ? frameIndex <= attack.startFrameIndex + PROJECTILE_LIFETIME_FRAMES
    : stillOut(attack);
  return reaches ? attack : undefined;
}

/** Gives each finisher its role. Runs before `markCombos`, which leaves finishers alone. */
function markFinishers(
  replay: Replay,
  victimPort: PortIndex,
  hits: readonly Hit[],
): void {
  const stateAt = (i: number) => replay.frames[i]?.ports[victimPort]?.state;
  const lastFrameIndex = replay.frames.length - 1;
  const diesAtEnd = lastStockLossUnrecorded(replay, victimPort);
  const verdicts = computeRecoveryVerdictSpans(replay).filter(
    (span) =>
      span.port === victimPort &&
      span.kind === RecoveryVerdictEventKind.RecoveryVerdict,
  );
  // The attack that sent them somewhere there is no way back from, while they are not back.
  let finisher: Entry | undefined;

  hits.forEach(({ frameIndex, attack }, k) => {
    const nextHit = hits[k + 1]?.frameIndex ?? replay.frames.length;
    let regainedControl = false;
    let safe = false;
    let died = false;
    let end = frameIndex;
    for (let i = frameIndex + 1; i < nextHit; i++) {
      const state = stateAt(i);
      if (!state) continue;
      end = i;
      if (
        isDeadOrRespawningState(state.actionStateId) ||
        (i === lastFrameIndex && diesAtEnd)
      ) {
        died = true;
        break;
      }
      const helpless =
        isHitstunState(state.actionStateId, state.hitstunCounter) ||
        isCaptureState(state.actionStateId);
      if (helpless) continue;
      if (state.grounded || isLedgeGrabState(state.actionStateId)) {
        safe = true;
        break;
      }
      regainedControl = true;
    }
    // The hit that ends the match can land on its last frame.
    if (frameIndex === lastFrameIndex && diesAtEnd) died = true;

    if (attack && !finisher) {
      const verdict = verdicts.find(
        (span) =>
          span.verdictFrameIndex > frameIndex && span.verdictFrameIndex <= end,
      )?.verdict;
      const finish =
        verdict === RecoveryVerdict.Dead
          ? FinishKind.NoReturn
          : died && !regainedControl
            ? FinishKind.Kill
            : undefined;
      if (finish) {
        attack.roles.push(AttackRole.Finisher);
        attack.finish = finish;
        finisher = attack;
      }
    }
    if (died && finisher) finisher.deathFrameIndex = end;
    if (safe || died) finisher = undefined;
  });
}

function markCombos(
  replay: Replay,
  victimPort: PortIndex,
  attacks: readonly Entry[],
): void {
  for (const combo of computeCombos(replay)) {
    if (combo.victimPort !== victimPort) continue;
    attacks
      .filter(
        ({ firstHitFrameIndex: hit }) =>
          hit !== undefined &&
          hit >= combo.startFrameIndex &&
          hit <= combo.comboEndFrameIndex,
      )
      .sort((a, b) => a.firstHitFrameIndex! - b.firstHitFrameIndex!)
      .forEach((attack, k) => {
        attack.comboPosition = k + 1;
        if (k > 0 && !attack.finish) attack.roles.push(AttackRole.Combo);
      });
  }
}

/** How many times each move was thrown. */
export type AttackCounts = Partial<Record<AttackMoveId, number>>;

/** One player's attacks by what they were used for. An attack with two roles is in both. */
export interface AttackDistribution {
  /** Absent without neutral analysis. */
  readonly neutral?: AttackCounts;
  readonly combo: AttackCounts;
  readonly finisher: AttackCounts;
  /** Attacks with no role: missed edge guards, attacks thrown while losing, and so on. */
  readonly other: AttackCounts;
}

/** Counts one player's attacks by role and move. */
export function attackDistribution(
  attacks: readonly Attack[],
  port: PortIndex,
): AttackDistribution {
  const count = (matches: (attack: Attack) => boolean): AttackCounts => {
    const counts: AttackCounts = {};
    for (const attack of attacks) {
      if (attack.port !== port || !matches(attack)) continue;
      counts[attack.move] = (counts[attack.move] ?? 0) + 1;
    }
    return counts;
  };
  const having = (role: AttackRole) => count((a) => a.roles.includes(role));
  return {
    ...(attacks.some((a) => a.advantagePort !== undefined)
      ? { neutral: having(AttackRole.Neutral) }
      : {}),
    combo: having(AttackRole.Combo),
    finisher: having(AttackRole.Finisher),
    other: count((a) => a.roles.length === 0),
  };
}
