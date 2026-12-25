import {
  ActionStateId,
  getSeatedPorts,
  isCaptureState,
  isJigglypuffCharacter,
  isNessCharacter,
  isShieldBreakState,
  isShieldStunState,
  isYoshiCharacter,
  type PortIndex,
  type Replay,
} from "@hopskipnfall/rmgr";
import { improveComboMeter } from "./comboMeter.js";

export function hasCharacterMeta(
  characterId: number,
  goodName?: string,
): boolean {
  return (
    isJigglypuffCharacter(characterId, goodName) ||
    isNessCharacter(characterId, goodName) ||
    isYoshiCharacter(characterId, goodName)
  );
}

export const JigglypuffFThrowEventKind = {
  FthrowEntered: "fthrow-entered",
  FthrowSuccess: "fthrow-success",
  FthrowFailure: "fthrow-failure",
} as const;
export type JigglypuffFThrowEventKind =
  (typeof JigglypuffFThrowEventKind)[keyof typeof JigglypuffFThrowEventKind];

export interface JigglypuffFThrowEvent {
  readonly frame: number;
  readonly frameIndex: number;
  readonly kind: JigglypuffFThrowEventKind;
  readonly puffPort: PortIndex;
  readonly victimPort: PortIndex;
  readonly followupHits?: number;
}

export interface JigglypuffFThrowStats {
  readonly totalThrows: number;
  readonly followupSuccesses: number;
  readonly noFollowups: number;
  readonly followupRate: number | null;
}

/** Grace window in frames (0.5 seconds at 60 FPS) after combo counter resets. */
export const FTHROW_GRACE_WINDOW_FRAMES = 30;

/**
 * Detects all Jigglypuff Forward Throw (ThrowF: 0x0a9) events and tracks whether
 * Puff follows up with another hit or drops the combo.
 * If a hit lands within 0.5s (30 frames) after the combo counter resets, it is still counted.
 */
export function computeJigglypuffFThrowEvents(
  input: Replay,
): JigglypuffFThrowEvent[] {
  const replay = improveComboMeter(input);
  const events: JigglypuffFThrowEvent[] = [];
  const seated = getSeatedPorts(replay);
  if (seated.length !== 2) return events;

  const [port0, port1] = seated as [PortIndex, PortIndex];

  for (const puffPort of [port0, port1]) {
    const charId = replay.matchSettings?.characterId[puffPort];
    if (!isJigglypuffCharacter(charId ?? -1)) continue;

    const oppPort = puffPort === port0 ? port1 : port0;
    let inThrowSequence = false;
    let throwAnimationActive = false;
    let baseComboCount = 0;
    let baseThrowDamage = 0;
    let resetFrame: number | null = null;

    for (let f = 0; f < replay.frames.length; f++) {
      const puffPost = replay.frames[f]?.ports[puffPort]?.state;
      const oppPost = replay.frames[f]?.ports[oppPort]?.state;
      if (!puffPost || !oppPost) continue;

      const isThrowF = puffPost.actionStateId === ActionStateId.ThrowF;

      if (isThrowF && !throwAnimationActive) {
        throwAnimationActive = true;
        inThrowSequence = true;
        resetFrame = null;
        baseComboCount = oppPost.comboHitCount;
        baseThrowDamage = oppPost.damagePercent;

        events.push({
          frame: f,
          frameIndex: f,
          kind: JigglypuffFThrowEventKind.FthrowEntered,
          puffPort,
          victimPort: oppPort,
        });
      } else if (throwAnimationActive) {
        // While Puff is performing ThrowF, update base values with the throw's release hit
        baseComboCount = Math.max(baseComboCount, oppPost.comboHitCount);
        baseThrowDamage = Math.max(baseThrowDamage, oppPost.damagePercent);

        if (!isThrowF) {
          throwAnimationActive = false;
        }
      }

      if (inThrowSequence && !throwAnimationActive) {
        // Puff has finished the throw animation. Now check for follow-up hits.
        const hitLanded =
          oppPost.damagePercent > baseThrowDamage ||
          (resetFrame === null
            ? oppPost.comboHitCount > baseComboCount
            : oppPost.comboHitCount > 0);

        if (hitLanded) {
          events.push({
            frame: f,
            frameIndex: f,
            kind: JigglypuffFThrowEventKind.FthrowSuccess,
            puffPort,
            victimPort: oppPort,
            followupHits: oppPost.comboHitCount || 1,
          });
          inThrowSequence = false;
          resetFrame = null;
        } else if (oppPost.comboHitCount === 0) {
          // If opponent combo counter is 0 or hitstun ended
          if (resetFrame === null) {
            resetFrame = f;
          } else if (f - resetFrame >= FTHROW_GRACE_WINDOW_FRAMES) {
            events.push({
              frame: f,
              frameIndex: f,
              kind: JigglypuffFThrowEventKind.FthrowFailure,
              puffPort,
              victimPort: oppPort,
            });
            inThrowSequence = false;
            resetFrame = null;
          }
        }
      }
    }

    if (inThrowSequence) {
      // Replay ended without follow-up hit
      events.push({
        frame: replay.frames.length - 1,
        frameIndex: replay.frames.length - 1,
        kind: JigglypuffFThrowEventKind.FthrowFailure,
        puffPort,
        victimPort: oppPort,
      });
    }
  }

  return events.sort((a, b) => a.frameIndex - b.frameIndex);
}

export function computeJigglypuffFThrowStats(
  events: JigglypuffFThrowEvent[],
  puffPort: PortIndex,
): JigglypuffFThrowStats {
  const portEvents = events.filter((e) => e.puffPort === puffPort);
  const totalThrows = portEvents.filter(
    (e) => e.kind === JigglypuffFThrowEventKind.FthrowEntered,
  ).length;
  const followupSuccesses = portEvents.filter(
    (e) => e.kind === JigglypuffFThrowEventKind.FthrowSuccess,
  ).length;
  const noFollowups = portEvents.filter(
    (e) => e.kind === JigglypuffFThrowEventKind.FthrowFailure,
  ).length;

  const resolved = followupSuccesses + noFollowups;
  const followupRate =
    resolved > 0 ? (followupSuccesses / resolved) * 100 : null;

  return {
    totalThrows,
    followupSuccesses,
    noFollowups,
    followupRate,
  };
}

export interface JigglypuffFThrowSituation {
  readonly enteredFrame: number;
  readonly enteredFrameIndex: number;
  readonly outcomeFrameIndex: number;
  readonly puffPort: PortIndex;
  readonly victimPort: PortIndex;
  readonly followupHits?: number;
  readonly outcome: "success" | "failure" | "open";
}

export function getJigglypuffFThrowSituations(
  events: JigglypuffFThrowEvent[],
  puffPort: PortIndex,
): JigglypuffFThrowSituation[] {
  const situations: JigglypuffFThrowSituation[] = [];
  const portEvents = events.filter((e) => e.puffPort === puffPort);

  let currentEntered: JigglypuffFThrowEvent | null = null;

  for (const ev of portEvents) {
    if (ev.kind === JigglypuffFThrowEventKind.FthrowEntered) {
      if (currentEntered) {
        situations.push({
          enteredFrame: currentEntered.frame,
          enteredFrameIndex: currentEntered.frameIndex,
          outcomeFrameIndex: ev.frameIndex,
          puffPort: currentEntered.puffPort,
          victimPort: currentEntered.victimPort,
          followupHits: 0,
          outcome: "open",
        });
      }
      currentEntered = ev;
    } else if (
      ev.kind === JigglypuffFThrowEventKind.FthrowSuccess ||
      ev.kind === JigglypuffFThrowEventKind.FthrowFailure
    ) {
      if (currentEntered) {
        situations.push({
          enteredFrame: currentEntered.frame,
          enteredFrameIndex: currentEntered.frameIndex,
          outcomeFrameIndex: ev.frameIndex,
          puffPort: currentEntered.puffPort,
          victimPort: currentEntered.victimPort,
          followupHits: ev.followupHits ?? 0,
          outcome:
            ev.kind === JigglypuffFThrowEventKind.FthrowSuccess
              ? "success"
              : "failure",
        });
        currentEntered = null;
      }
    }
  }

  if (currentEntered) {
    situations.push({
      enteredFrame: currentEntered.frame,
      enteredFrameIndex: currentEntered.frameIndex,
      outcomeFrameIndex: currentEntered.frameIndex,
      puffPort: currentEntered.puffPort,
      victimPort: currentEntered.victimPort,
      followupHits: 0,
      outcome: "open",
    });
  }

  return situations;
}

export const ShieldPressureEventKind = {
  ShieldPressureEntered: "shield-pressure-entered",
  ShieldBreak: "shield-break",
  ShieldGrab: "shield-grab",
  ShieldEscape: "shield-escape",
} as const;
export type ShieldPressureEventKind =
  (typeof ShieldPressureEventKind)[keyof typeof ShieldPressureEventKind];

export interface ShieldPressureSituation {
  readonly enteredFrame: number;
  readonly enteredFrameIndex: number;
  readonly outcomeFrameIndex: number;
  readonly attackerPort: PortIndex;
  readonly defenderPort: PortIndex;
  readonly hitsOnShield: number;
  readonly outcome: "shield-break" | "shield-grab" | "shield-escape" | "open";
}

export function getShieldPressureSituations(
  events: ShieldPressureEvent[],
  attackerPort: PortIndex,
): ShieldPressureSituation[] {
  const situations: ShieldPressureSituation[] = [];
  const portEvents = events.filter((e) => e.attackerPort === attackerPort);

  let currentEntered: ShieldPressureEvent | null = null;

  for (const ev of portEvents) {
    if (ev.kind === ShieldPressureEventKind.ShieldPressureEntered) {
      if (currentEntered) {
        situations.push({
          enteredFrame: currentEntered.frame,
          enteredFrameIndex: currentEntered.frameIndex,
          outcomeFrameIndex: ev.frameIndex,
          attackerPort: currentEntered.attackerPort,
          defenderPort: currentEntered.defenderPort,
          hitsOnShield: currentEntered.hitsOnShield ?? 2,
          outcome: "open",
        });
      }
      currentEntered = ev;
    } else if (
      ev.kind === ShieldPressureEventKind.ShieldBreak ||
      ev.kind === ShieldPressureEventKind.ShieldGrab ||
      ev.kind === ShieldPressureEventKind.ShieldEscape
    ) {
      if (currentEntered) {
        situations.push({
          enteredFrame: currentEntered.frame,
          enteredFrameIndex: currentEntered.frameIndex,
          outcomeFrameIndex: ev.frameIndex,
          attackerPort: currentEntered.attackerPort,
          defenderPort: currentEntered.defenderPort,
          hitsOnShield: ev.hitsOnShield ?? currentEntered.hitsOnShield ?? 2,
          outcome: ev.kind,
        });
        currentEntered = null;
      }
    }
  }

  if (currentEntered) {
    situations.push({
      enteredFrame: currentEntered.frame,
      enteredFrameIndex: currentEntered.frameIndex,
      outcomeFrameIndex: currentEntered.frameIndex,
      attackerPort: currentEntered.attackerPort,
      defenderPort: currentEntered.defenderPort,
      hitsOnShield: currentEntered.hitsOnShield ?? 2,
      outcome: "open",
    });
  }

  return situations;
}

export interface ShieldPressureEvent {
  readonly frame: number;
  readonly frameIndex: number;
  readonly kind: ShieldPressureEventKind;
  readonly attackerPort: PortIndex;
  readonly defenderPort: PortIndex;
  readonly hitsOnShield?: number;
}

export interface ShieldPressureStats {
  readonly totalPressures: number; // 2+ confirmed hits on shield
  readonly shieldBreaks: number;
  readonly grabs: number;
  readonly neither: number;
  readonly shieldBreakRate: number | null;
  readonly grabRate: number | null;
  readonly conversionRate: number | null;
}

export const SHIELD_PRESSURE_GRACE_WINDOW_FRAMES = 30; // 0.5s at 60fps

/**
 * Tracks Shield Pressure for Ness and Yoshi:
 * Specifically detects multi-hit shield attacks (>= 2 confirmed hits on shield)
 * and resolves outcomes:
 * 1. Shield Break (0x09e - 0x0a2)
 * 2. Grab (Attacker lands a grab during or within 0.5s of shield pressure)
 * 3. Neither (Opponent escapes / resets safely)
 */
export function computeShieldPressureEvents(
  replay: Replay,
): ShieldPressureEvent[] {
  const events: ShieldPressureEvent[] = [];
  const seated = getSeatedPorts(replay);
  if (seated.length !== 2) return events;

  const [port0, port1] = seated as [PortIndex, PortIndex];

  for (const attackerPort of [port0, port1]) {
    const charId = replay.matchSettings?.characterId[attackerPort];
    if (!isNessCharacter(charId ?? -1) && !isYoshiCharacter(charId ?? -1)) {
      continue;
    }

    const defenderPort = attackerPort === port0 ? port1 : port0;
    let inPressure = false;
    let hitsOnShield = 0;
    let lastDefenderState = 0;
    let qualifiedTwoHits = false;
    let lastStunFrame = 0;
    let resolved = false;

    for (let f = 0; f < replay.frames.length; f++) {
      const attPost = replay.frames[f]?.ports[attackerPort]?.state;
      const defPost = replay.frames[f]?.ports[defenderPort]?.state;
      if (!attPost || !defPost) continue;

      const defInShieldStun = isShieldStunState(defPost.actionStateId);
      const defInShieldBreak = isShieldBreakState(defPost.actionStateId);
      const attInGrab =
        (attPost.actionStateId >= ActionStateId.Grab &&
          attPost.actionStateId <= ActionStateId.ThrowB) ||
        isCaptureState(defPost.actionStateId);

      // Detect hit on shield
      if (defInShieldStun) {
        if (!inPressure) {
          inPressure = true;
          hitsOnShield = 1;
          qualifiedTwoHits = false;
          resolved = false;
        } else {
          // Subsequent hit in sequence: ShieldStun with actionFrameCounter 0 or transition back into ShieldStun
          if (
            lastDefenderState !== ActionStateId.ShieldStun ||
            defPost.actionFrameCounter === 0
          ) {
            hitsOnShield++;
            if (hitsOnShield >= 2 && !qualifiedTwoHits) {
              qualifiedTwoHits = true;
              events.push({
                frame: f,
                frameIndex: f,
                kind: ShieldPressureEventKind.ShieldPressureEntered,
                attackerPort,
                defenderPort,
                hitsOnShield,
              });
            }
          }
        }
        lastStunFrame = f;
      }

      if (inPressure && qualifiedTwoHits && !resolved) {
        if (defInShieldBreak) {
          events.push({
            frame: f,
            frameIndex: f,
            kind: ShieldPressureEventKind.ShieldBreak,
            attackerPort,
            defenderPort,
            hitsOnShield,
          });
          resolved = true;
          inPressure = false;
        } else if (
          attInGrab &&
          f - lastStunFrame <= SHIELD_PRESSURE_GRACE_WINDOW_FRAMES
        ) {
          events.push({
            frame: f,
            frameIndex: f,
            kind: ShieldPressureEventKind.ShieldGrab,
            attackerPort,
            defenderPort,
            hitsOnShield,
          });
          resolved = true;
          inPressure = false;
        } else if (f - lastStunFrame > SHIELD_PRESSURE_GRACE_WINDOW_FRAMES) {
          events.push({
            frame: f,
            frameIndex: f,
            kind: ShieldPressureEventKind.ShieldEscape,
            attackerPort,
            defenderPort,
            hitsOnShield,
          });
          resolved = true;
          inPressure = false;
        }
      } else if (inPressure && !qualifiedTwoHits) {
        if (f - lastStunFrame > SHIELD_PRESSURE_GRACE_WINDOW_FRAMES) {
          inPressure = false;
        }
      }

      lastDefenderState = defPost.actionStateId;
    }

    if (inPressure && qualifiedTwoHits && !resolved) {
      events.push({
        frame: replay.frames.length - 1,
        frameIndex: replay.frames.length - 1,
        kind: ShieldPressureEventKind.ShieldEscape,
        attackerPort,
        defenderPort,
        hitsOnShield,
      });
    }
  }

  return events.sort((a, b) => a.frameIndex - b.frameIndex);
}

export function computeShieldPressureStats(
  events: ShieldPressureEvent[],
  attackerPort: PortIndex,
): ShieldPressureStats {
  const portEvents = events.filter((e) => e.attackerPort === attackerPort);
  const totalPressures = portEvents.filter(
    (e) => e.kind === ShieldPressureEventKind.ShieldPressureEntered,
  ).length;
  const shieldBreaks = portEvents.filter(
    (e) => e.kind === ShieldPressureEventKind.ShieldBreak,
  ).length;
  const grabs = portEvents.filter(
    (e) => e.kind === ShieldPressureEventKind.ShieldGrab,
  ).length;
  const neither = portEvents.filter(
    (e) => e.kind === ShieldPressureEventKind.ShieldEscape,
  ).length;

  const shieldBreakRate =
    totalPressures > 0 ? (shieldBreaks / totalPressures) * 100 : null;
  const grabRate = totalPressures > 0 ? (grabs / totalPressures) * 100 : null;
  const conversionRate =
    totalPressures > 0 ? ((shieldBreaks + grabs) / totalPressures) * 100 : null;

  return {
    totalPressures,
    shieldBreaks,
    grabs,
    neither,
    shieldBreakRate,
    grabRate,
    conversionRate,
  };
}
