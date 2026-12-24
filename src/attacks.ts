import { ActionStateId } from "@hopskipnfall/rmgr";
import {
  isFoxCharacter,
  isFalconCharacter,
  isSamusCharacter,
  isLinkCharacter,
  isLucasCharacter,
} from "./characterSpecials.js";

export const AttackType = {
  Tilt: "tilt",
  Smash: "smash",
  Aerial: "aerial",
  Jab: "jab",
  Grab: "grab",
  DashAttack: "dash-attack",
  GetupAttack: "getup-attack",
  LedgeAttack: "ledge-attack",
} as const;
export type AttackType = (typeof AttackType)[keyof typeof AttackType];
export const AttackDirection = {
  Up: "up",
  Down: "down",
  Forward: "forward",
  Back: "back",
  Neutral: "neutral",
} as const;
export type AttackDirection =
  (typeof AttackDirection)[keyof typeof AttackDirection];

export interface AttackInfo {
  type: AttackType;
  direction: AttackDirection;
  subType?: "quick" | "slow";
}

export function getAttackInfo(
  actionStateId: number,
  characterId?: number,
): AttackInfo | null {
  // Ground Get-Up Attacks
  if (
    actionStateId === ActionStateId.DownAttackD ||
    actionStateId === ActionStateId.DownAttackU
  ) {
    return { type: AttackType.GetupAttack, direction: AttackDirection.Neutral };
  }

  // Ledge Attacks (CliffAttackQuick/Slow are climbing up from ledge; CliffAttackQuick2/Slow2 are active attack strikes)
  if (actionStateId === ActionStateId.CliffAttackQuick2) {
    return {
      type: AttackType.LedgeAttack,
      direction: AttackDirection.Forward,
      subType: "quick",
    };
  }
  if (actionStateId === ActionStateId.CliffAttackSlow2) {
    return {
      type: AttackType.LedgeAttack,
      direction: AttackDirection.Forward,
      subType: "slow",
    };
  }

  // Jabs
  if (
    actionStateId === ActionStateId.Jab1 ||
    actionStateId === ActionStateId.Jab2
  ) {
    return { type: AttackType.Jab, direction: AttackDirection.Forward };
  }

  // Dash Attack
  if (actionStateId === ActionStateId.DashAttack) {
    return { type: AttackType.DashAttack, direction: AttackDirection.Forward };
  }

  // Grabs (Grab / GrabPull / GrabWait)
  // Note: Link, Samus, and Lucas in GrabWait are holding an opponent; tether is retracted
  if (
    actionStateId === ActionStateId.Grab ||
    actionStateId === ActionStateId.GrabPull ||
    (actionStateId === ActionStateId.GrabWait &&
      !(
        characterId !== undefined &&
        (isLinkCharacter(characterId) ||
          isSamusCharacter(characterId) ||
          isLucasCharacter(characterId))
      ))
  ) {
    return { type: AttackType.Grab, direction: AttackDirection.Forward };
  }

  // Grounded Tilts
  if (actionStateId === ActionStateId.UTilt) {
    return { type: AttackType.Tilt, direction: AttackDirection.Up };
  }
  if (actionStateId === ActionStateId.DTilt) {
    return { type: AttackType.Tilt, direction: AttackDirection.Down };
  }
  if (
    actionStateId >= ActionStateId.FTilt1 &&
    actionStateId <= ActionStateId.FTilt5
  ) {
    return { type: AttackType.Tilt, direction: AttackDirection.Forward };
  }

  // Grounded Smashes
  if (actionStateId === ActionStateId.USmash) {
    return { type: AttackType.Smash, direction: AttackDirection.Up };
  }
  if (actionStateId === ActionStateId.DSmash) {
    return { type: AttackType.Smash, direction: AttackDirection.Down };
  }
  if (
    actionStateId >= ActionStateId.FSmash1 &&
    actionStateId <= ActionStateId.FSmash5
  ) {
    return { type: AttackType.Smash, direction: AttackDirection.Forward };
  }

  // Aerial Attacks
  if (actionStateId === ActionStateId.Nair) {
    return { type: AttackType.Aerial, direction: AttackDirection.Neutral };
  }
  if (actionStateId === ActionStateId.Fair) {
    return { type: AttackType.Aerial, direction: AttackDirection.Forward };
  }
  if (actionStateId === ActionStateId.Bair) {
    return { type: AttackType.Aerial, direction: AttackDirection.Back };
  }
  if (actionStateId === ActionStateId.Uair) {
    return { type: AttackType.Aerial, direction: AttackDirection.Up };
  }
  if (actionStateId === ActionStateId.Dair) {
    return { type: AttackType.Aerial, direction: AttackDirection.Down };
  }

  return null;
}

/**
 * Returns whether a character can angle their attack (specifically forward tilt or forward smash).
 * - Fox, Captain Falcon, Samus can angle forward tilt (FTilt) attacks.
 * - Captain Falcon, Samus can angle forward smash (FSmash) attacks.
 */
export function canAngleAttack(
  characterId: number,
  attack: AttackInfo,
): boolean {
  if (attack.direction !== AttackDirection.Forward) {
    return false;
  }
  if (attack.type === AttackType.Tilt) {
    return (
      isFoxCharacter(characterId) ||
      isFalconCharacter(characterId) ||
      isSamusCharacter(characterId)
    );
  }
  if (attack.type === AttackType.Smash) {
    return isFalconCharacter(characterId) || isSamusCharacter(characterId);
  }
  return false;
}
