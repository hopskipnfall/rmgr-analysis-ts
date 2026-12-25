import {
  getSeatedPorts,
  isRespawnState,
  type PortIndex,
  type Replay,
} from "@hopskipnfall/rmgr";
import { improveComboMeter } from "./comboMeter.js";

/** Duration of spawn invulnerability after dropping off the revival platform (120f = 2.0s). */
export const POST_DROP_INVULNERABILITY_FRAMES = 120;

export const AngelInvincibilityEventKind = {
  AngelEntered: "angel-entered",
  AngelAvoidSuccess: "angel-avoid-success",
  AngelAvoidFailure: "angel-avoid-failure",
} as const;
export type AngelInvincibilityEventKind =
  (typeof AngelInvincibilityEventKind)[keyof typeof AngelInvincibilityEventKind];

export interface AngelInvincibilityEvent {
  readonly frame: number;
  readonly frameIndex: number;
  readonly kind: AngelInvincibilityEventKind;
  /** Port that has angel / spawn protection. */
  readonly respawnPort: PortIndex;
  /** Opponent port attempting to avoid the invincible player. */
  readonly oppPort: PortIndex;
  /** Damage taken by the opponent during this angel protection window. */
  readonly damageTaken?: number;
  /** Combos that hit the opponent during this angel protection window. */
  readonly hitsTaken?: number;
}

export interface AngelInvincibilityStats {
  /** Times this player respawned with angel protection. */
  angelSituations: number;
  /** Times this player successfully dealt hits/damage while having angel protection. */
  angelHitsDealt: number;
  /** Total damage dealt while having angel protection. */
  angelDamageDealt: number;

  /** Times the opponent respawned with angel protection. */
  avoidSituations: number;
  /** Times this player successfully avoided the opponent (0 hits, 0 damage taken). */
  avoidSuccesses: number;
  /** Total damage taken while the opponent had angel protection. */
  damageTakenDuringOpponentAngel: number;
  /** Total hits taken while the opponent had angel protection. */
  hitsTakenDuringOpponentAngel: number;
}

/**
 * Computes all angel (spawn/respawn) invincibility events in chronological order.
 * Tracks the platform descent/wait and the subsequent 120-frame (2-second)
 * post-drop spawn invincibility window.
 */
export function computeAngelInvincibilityEvents(
  input: Replay,
): AngelInvincibilityEvent[] {
  const replay = improveComboMeter(input);
  const events: AngelInvincibilityEvent[] = [];
  const seated = getSeatedPorts(replay);
  if (seated.length !== 2) return events;

  const [portA, portB] = seated as [PortIndex, PortIndex];

  for (const respawnPort of seated) {
    const oppPort = respawnPort === portA ? portB : portA;
    let inPlatform = false;
    let startIdx = 0;

    for (let i = 0; i < replay.frames.length; i++) {
      const f = replay.frames[i];
      if (!f) continue;
      const pPost = f.ports[respawnPort]?.state;
      if (!pPost) continue;

      const isPlat = isRespawnState(pPost.actionStateId);

      if (isPlat && !inPlatform) {
        inPlatform = true;
        startIdx = i;

        events.push({
          frame: f.frame,
          frameIndex: i,
          kind: AngelInvincibilityEventKind.AngelEntered,
          respawnPort,
          oppPort,
        });
      } else if (!isPlat && inPlatform) {
        inPlatform = false;
        const dropIdx = i;
        const endIdx = Math.min(
          replay.frames.length - 1,
          dropIdx + POST_DROP_INVULNERABILITY_FRAMES,
        );
        const endFrame = replay.frames[endIdx]?.frame ?? f.frame;

        // Only what lands in the window counts, so compare against the frame before it.
        const before = replay.frames[startIdx - 1]?.ports[oppPort]?.state;
        const oppDamageAtStart =
          (before ?? replay.frames[startIdx]?.ports[oppPort]?.state)
            ?.damagePercent ?? 0;
        const oppDamageAtEnd =
          replay.frames[endIdx]?.ports[oppPort]?.state?.damagePercent ?? 0;
        const damageTaken = Math.max(0, oppDamageAtEnd - oppDamageAtStart);

        // One per combo that gets a hit in the window, even if it was already running.
        let hitsTaken = 0;
        let lastCombo = before?.comboHitCount ?? 0;
        let counted = false;
        for (let j = startIdx; j <= endIdx; j++) {
          const oPost = replay.frames[j]?.ports[oppPort]?.state;
          if (!oPost) continue;
          if (oPost.comboHitCount === 0) {
            counted = false;
          } else if (oPost.comboHitCount !== lastCombo && !counted) {
            hitsTaken++;
            counted = true;
          }
          lastCombo = oPost.comboHitCount;
        }

        const avoided = hitsTaken === 0 && damageTaken === 0;

        events.push({
          frame: endFrame,
          frameIndex: endIdx,
          kind: avoided
            ? AngelInvincibilityEventKind.AngelAvoidSuccess
            : AngelInvincibilityEventKind.AngelAvoidFailure,
          respawnPort,
          oppPort,
          damageTaken,
          hitsTaken,
        });
      }
    }
  }

  events.sort((a, b) => a.frameIndex - b.frameIndex);
  return events;
}

/**
 * Computes aggregate Angel Invincibility statistics from the perspective of `port`.
 */
export function computeAngelInvincibilityStats(
  events: readonly AngelInvincibilityEvent[],
  port: PortIndex,
): AngelInvincibilityStats {
  let angelSituations = 0;
  let angelHitsDealt = 0;
  let angelDamageDealt = 0;

  let avoidSituations = 0;
  let avoidSuccesses = 0;
  let damageTakenDuringOpponentAngel = 0;
  let hitsTakenDuringOpponentAngel = 0;

  for (const ev of events) {
    if (ev.kind === AngelInvincibilityEventKind.AngelEntered) {
      if (ev.respawnPort === port) {
        angelSituations++;
      } else if (ev.oppPort === port) {
        avoidSituations++;
      }
    } else if (
      ev.kind === AngelInvincibilityEventKind.AngelAvoidSuccess ||
      ev.kind === AngelInvincibilityEventKind.AngelAvoidFailure
    ) {
      if (ev.respawnPort === port) {
        if (ev.kind === AngelInvincibilityEventKind.AngelAvoidFailure) {
          angelHitsDealt += ev.hitsTaken ?? 1;
          angelDamageDealt += ev.damageTaken ?? 0;
        }
      } else if (ev.oppPort === port) {
        if (ev.kind === AngelInvincibilityEventKind.AngelAvoidSuccess) {
          avoidSuccesses++;
        } else {
          damageTakenDuringOpponentAngel += ev.damageTaken ?? 0;
          hitsTakenDuringOpponentAngel += ev.hitsTaken ?? 1;
        }
      }
    }
  }

  return {
    angelSituations,
    angelHitsDealt,
    angelDamageDealt,
    avoidSituations,
    avoidSuccesses,
    damageTakenDuringOpponentAngel,
    hitsTakenDuringOpponentAngel,
  };
}
