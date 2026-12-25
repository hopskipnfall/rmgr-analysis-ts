import {
  CharacterId,
  isCaptainFalconCharacter as rmgrIsCaptainFalconCharacter,
  isDonkeyKongCharacter as rmgrIsDonkeyKongCharacter,
  isFoxCharacter as rmgrIsFoxCharacter,
  isJigglypuffCharacter as rmgrIsJigglypuffCharacter,
  isKirbyCharacter as rmgrIsKirbyCharacter,
  isLinkCharacter as rmgrIsLinkCharacter,
  isLuigiCharacter as rmgrIsLuigiCharacter,
  isMarioCharacter as rmgrIsMarioCharacter,
  isNessCharacter as rmgrIsNessCharacter,
  isPikachuCharacter as rmgrIsPikachuCharacter,
  isSamusCharacter as rmgrIsSamusCharacter,
  isYoshiCharacter as rmgrIsYoshiCharacter,
  type PortIndex,
  type Replay,
} from "@hopskipnfall/rmgr";

/** The is...Like checks take in every fighter whose specials use the same states, clones too. */
export function isMarioLike(characterId: number): boolean {
  return (
    rmgrIsMarioCharacter(characterId) ||
    characterId === CharacterId.MetalMario ||
    characterId === CharacterId.DrMario ||
    characterId === CharacterId.PolygonDrMario
  );
}

export function isLuigiLike(characterId: number): boolean {
  return (
    rmgrIsLuigiCharacter(characterId) ||
    characterId === CharacterId.MetalLuigi ||
    characterId === CharacterId.DrLuigi
  );
}

export function isDonkeyKongLike(characterId: number): boolean {
  return (
    rmgrIsDonkeyKongCharacter(characterId) ||
    characterId === CharacterId.GiantDK
  );
}

export function isSamusLike(characterId: number): boolean {
  return (
    rmgrIsSamusCharacter(characterId) ||
    characterId === CharacterId.DarkSamus ||
    characterId === CharacterId.PolygonDarkSamus
  );
}

export function isLinkLike(characterId: number): boolean {
  return (
    rmgrIsLinkCharacter(characterId) ||
    characterId === CharacterId.YoungLink ||
    characterId === CharacterId.PolygonYoungLink
  );
}

export function isYoshiCharacter(characterId: number): boolean {
  return rmgrIsYoshiCharacter(characterId);
}

export function isKirbyCharacter(characterId: number): boolean {
  return rmgrIsKirbyCharacter(characterId);
}

export function isJigglypuffCharacter(characterId: number): boolean {
  return rmgrIsJigglypuffCharacter(characterId);
}

export function isNessLike(characterId: number): boolean {
  return (
    rmgrIsNessCharacter(characterId) ||
    characterId === CharacterId.Lucas ||
    characterId === CharacterId.PolygonLucas
  );
}

export function isLucasCharacter(characterId: number): boolean {
  return (
    characterId === CharacterId.Lucas ||
    characterId === CharacterId.PolygonLucas
  );
}

export function isBowserCharacter(characterId: number): boolean {
  return (
    characterId === CharacterId.Bowser ||
    characterId === CharacterId.GigaBowser ||
    characterId === CharacterId.PolygonBowser
  );
}

export function isFoxLike(characterId: number): boolean {
  return (
    rmgrIsFoxCharacter(characterId) ||
    characterId === CharacterId.Falco ||
    characterId === CharacterId.PolygonFalco
  );
}

export const FoxSpecialType = {
  FirefoxCharge: "firefox_charge",
  FirefoxFly: "firefox_fly",
  FirefoxEnd: "firefox_end",
  ShineStart: "shine_start",
  ShineLoop: "shine_loop",
  ShineHit: "shine_hit",
  ShineEnd: "shine_end",
  BlasterGun: "blaster_gun",
} as const;
export type FoxSpecialType =
  (typeof FoxSpecialType)[keyof typeof FoxSpecialType];

export function getFoxSpecialType(
  characterId: number,
  actionStateId: number,
): FoxSpecialType | null {
  if (!isFoxLike(characterId)) return null;

  // Neutral-B: Blaster gun stance (SpecialN 0x0e1, SpecialAirN 0x0e2).
  // The flying laser bolt itself is drawn via WPKind.Blaster.
  if (actionStateId === 0x0e1 || actionStateId === 0x0e2) {
    return FoxSpecialType.BlasterGun;
  }

  // Up-B Fire Fox Charge / Hold: SpecialHiStart..SpecialAirHiHold (0x0e3-0x0e6)
  if (actionStateId >= 0x0e3 && actionStateId <= 0x0e6) {
    return FoxSpecialType.FirefoxCharge;
  }
  // Up-B Fire Fox Flight: SpecialHi (0x0e7), SpecialAirHi (0x0e8)
  if (actionStateId === 0x0e7 || actionStateId === 0x0e8) {
    return FoxSpecialType.FirefoxFly;
  }
  // Up-B Fire Fox End / Bound: SpecialHiEnd (0x0e9), SpecialAirHiEnd (0x0ea), SpecialAirHiBound (0x0eb)
  if (actionStateId >= 0x0e9 && actionStateId <= 0x0eb) {
    return FoxSpecialType.FirefoxEnd;
  }

  // Down-B Reflector / Shine: ground (0x0ec-0x0f0) and air (0x0f1-0x0f5)
  if (actionStateId === 0x0ec || actionStateId === 0x0f1) {
    return FoxSpecialType.ShineStart;
  }
  if (actionStateId === 0x0ed || actionStateId === 0x0f2) {
    return FoxSpecialType.ShineHit;
  }
  if (actionStateId === 0x0ee || actionStateId === 0x0f3) {
    return FoxSpecialType.ShineEnd;
  }
  if (
    actionStateId === 0x0ef ||
    actionStateId === 0x0f0 ||
    actionStateId === 0x0f4 ||
    actionStateId === 0x0f5
  ) {
    return FoxSpecialType.ShineLoop;
  }

  return null;
}

/**
 * Computes Fox's flight angle in screen space radians (where 0 is right, -PI/2 is straight up, +PI/2 is down, PI is left).
 * Returns null if velocity cannot be determined.
 */
export function getFoxFlightAngle(
  replay?: Replay | null,
  frameIndex?: number,
  port?: PortIndex,
  post?: { positionX: number; positionY: number; facingDirection: 1 | -1 },
): number | null {
  if (
    !replay ||
    frameIndex === undefined ||
    frameIndex < 0 ||
    port === undefined ||
    !post
  ) {
    return null;
  }

  // Look back up to 4 frames for velocity delta
  let prevX: number | null = null;
  let prevY: number | null = null;
  for (let back = 1; back <= 4; back++) {
    const prevPost = replay.frames[frameIndex - back]?.ports[port]?.state;
    if (
      prevPost &&
      (Math.abs(prevPost.positionX - post.positionX) > 0.001 ||
        Math.abs(prevPost.positionY - post.positionY) > 0.001)
    ) {
      prevX = prevPost.positionX;
      prevY = prevPost.positionY;
      break;
    }
  }

  // If at start of flight (frame 0), look forward up to 4 frames
  if (prevX === null && frameIndex + 1 < replay.frames.length) {
    for (let fwd = 1; fwd <= 4; fwd++) {
      const fwdPost = replay.frames[frameIndex + fwd]?.ports[port]?.state;
      if (
        fwdPost &&
        (Math.abs(fwdPost.positionX - post.positionX) > 0.001 ||
          Math.abs(fwdPost.positionY - post.positionY) > 0.001)
      ) {
        prevX = 2 * post.positionX - fwdPost.positionX;
        prevY = 2 * post.positionY - fwdPost.positionY;
        break;
      }
    }
  }

  if (prevX !== null && prevY !== null) {
    const dx = post.positionX - prevX;
    const dy = post.positionY - prevY;
    if (Math.hypot(dx, dy) > 0.001) {
      // In world coords: +Y is UP, -Y is DOWN.
      // In screen canvas: +Y is DOWN, -Y is UP.
      return Math.atan2(-dy, dx);
    }
  }

  return null;
}

export function isFalconCharacter(characterId: number): boolean {
  return rmgrIsCaptainFalconCharacter(characterId);
}

export const FalconSpecialType = {
  Punch: "punch",
  DiveReach: "dive_reach",
  DiveCatch: "dive_catch",
  DiveExplosion: "dive_explosion",
  Kick: "kick",
  KickAir: "kick_air",
  KickEnd: "kick_end",
} as const;
export type FalconSpecialType =
  (typeof FalconSpecialType)[keyof typeof FalconSpecialType];

export function getFalconSpecialType(
  characterId: number,
  actionStateId: number,
): FalconSpecialType | null {
  if (!isFalconCharacter(characterId)) return null;
  // Neutral-B: Falcon Punch (SpecialN 0x0e4, SpecialAirN 0x0e5)
  if (actionStateId === 0x0e4 || actionStateId === 0x0e5) {
    return FalconSpecialType.Punch;
  }
  // Down-B: Falcon Kick (SpecialLw 0x0e6, SpecialLwAir 0x0e7, SpecialLwLanding 0x0e8, SpecialAirLw 0x0e9, SpecialLwBound 0x0ea)
  if (actionStateId === 0x0e6 || actionStateId === 0x0e7) {
    return FalconSpecialType.Kick;
  }
  if (actionStateId === 0x0e8 || actionStateId === 0x0ea) {
    return FalconSpecialType.KickEnd;
  }
  if (actionStateId === 0x0e9) {
    return FalconSpecialType.KickAir;
  }
  // Up-B: Falcon Dive (SpecialHi 0x0eb, SpecialHiCatch 0x0ec, SpecialHiThrow 0x0ed, SpecialAirHi 0x0ee)
  if (actionStateId === 0x0eb || actionStateId === 0x0ee) {
    return FalconSpecialType.DiveReach;
  }
  if (actionStateId === 0x0ec) {
    return FalconSpecialType.DiveCatch;
  }
  if (actionStateId === 0x0ed) {
    return FalconSpecialType.DiveExplosion;
  }
  return null;
}

export function isPikachuCharacter(characterId: number): boolean {
  return rmgrIsPikachuCharacter(characterId);
}

export const PikachuSpecialType = {
  QuickAttack: "quick_attack",
  QuickAttackZip: "quick_attack_zip",
} as const;
export type PikachuSpecialType =
  (typeof PikachuSpecialType)[keyof typeof PikachuSpecialType];

export function getPikachuSpecialType(
  characterId: number,
  actionStateId: number,
): PikachuSpecialType | null {
  if (!isPikachuCharacter(characterId)) return null;
  // Neutral-B: Thunder Jolt (SpecialN 0x0de, SpecialAirN 0x0df) - rendered via
  // recorded Weapon objects (WPKind.ThunderJoltAir / WPKind.ThunderJoltGround).
  if (actionStateId === 0x0de || actionStateId === 0x0df) {
    return null;
  }
  // Down-B: Thunder (SpecialLwStart..SpecialAirLwEnd, 0x0e0..0x0e7) - rendered via
  // recorded Weapon objects (WPKind.ThunderHead / WPKind.ThunderTrail).
  if (actionStateId >= 0x0e0 && actionStateId <= 0x0e7) {
    return null;
  }
  // Up-B Quick Attack zip/flight states: SpecialHi (0x0e9), SpecialAirHi (0x0ec)
  if (actionStateId === 0x0e9 || actionStateId === 0x0ec) {
    return PikachuSpecialType.QuickAttackZip;
  }
  // Up-B Quick Attack startup/end states: SpecialHiStart (0x0e8), SpecialHiEnd (0x0ea),
  // SpecialAirHiStart (0x0eb), SpecialAirHiEnd (0x0ed)
  if (
    actionStateId === 0x0e8 ||
    actionStateId === 0x0ea ||
    actionStateId === 0x0eb ||
    actionStateId === 0x0ed
  ) {
    return PikachuSpecialType.QuickAttack;
  }
  return null;
}

export const YoshiSpecialType = {
  EggLayTongue: "egg_lay_tongue",
  EggThrow: "egg_throw",
  YoshiBombStart: "yoshi_bomb_start",
  YoshiBombPlummet: "yoshi_bomb_plummet",
  YoshiBombLand: "yoshi_bomb_land",
} as const;
export type YoshiSpecialType =
  (typeof YoshiSpecialType)[keyof typeof YoshiSpecialType];

export function getYoshiSpecialType(
  characterId: number,
  actionStateId: number,
): YoshiSpecialType | null {
  if (!isYoshiCharacter(characterId)) return null;
  // Up-B: Egg Throw (SpecialHi 0x0de, SpecialAirHi 0x0df)
  if (actionStateId === 0x0de || actionStateId === 0x0df) {
    return YoshiSpecialType.EggThrow;
  }
  // Down-B: Yoshi Bomb (SpecialLwStart 0x0e0, SpecialLwLanding 0x0e1, SpecialAirLwStart 0x0e2, SpecialAirLwLoop 0x0e3)
  if (actionStateId === 0x0e0) {
    return YoshiSpecialType.YoshiBombStart;
  }
  if (actionStateId === 0x0e1) {
    return YoshiSpecialType.YoshiBombLand;
  }
  if (actionStateId === 0x0e2 || actionStateId === 0x0e3) {
    return YoshiSpecialType.YoshiBombPlummet;
  }
  // Neutral-B: Egg Lay (SpecialN..SpecialAirNRelease, 0x0e4..0x0e9)
  if (actionStateId >= 0x0e4 && actionStateId <= 0x0e9) {
    return YoshiSpecialType.EggLayTongue;
  }
  return null;
}

export const DKSpecialType = {
  SpinningKong: "spinning_kong",
  HandSlap: "hand_slap",
  GiantPunchWindup: "giant_punch_windup",
  GiantPunch: "giant_punch",
} as const;
export type DKSpecialType = (typeof DKSpecialType)[keyof typeof DKSpecialType];

export function getDKSpecialType(
  characterId: number,
  actionStateId: number,
): DKSpecialType | null {
  if (!isDonkeyKongLike(characterId)) return null;
  // Neutral-B: Giant Punch windup (SpecialNStart 0x0de, SpecialAirNStart 0x0df, SpecialNLoop 0x0e0, SpecialAirNLoop 0x0e1)
  if (actionStateId >= 0x0de && actionStateId <= 0x0e1) {
    return DKSpecialType.GiantPunchWindup;
  }
  // Neutral-B: Giant Punch release (SpecialNEnd 0x0e2, SpecialAirNEnd 0x0e3, SpecialNFull 0x0e4, SpecialAirNFull 0x0e5)
  if (actionStateId >= 0x0e2 && actionStateId <= 0x0e5) {
    return DKSpecialType.GiantPunch;
  }
  // Up-B: Spinning Kong (SpecialHi 0x0e6, SpecialAirHi 0x0e7)
  if (actionStateId === 0x0e6 || actionStateId === 0x0e7) {
    return DKSpecialType.SpinningKong;
  }
  // Down-B: Hand Slap (SpecialLwStart 0x0e8, SpecialLwLoop 0x0e9, SpecialLwEnd 0x0ea)
  if (actionStateId >= 0x0e8 && actionStateId <= 0x0ea) {
    return DKSpecialType.HandSlap;
  }
  return null;
}

export const NessSpecialType = {
  PkThunderCharge: "pk_thunder_charge",
  PkThunderRocket: "pk_thunder_rocket",
  PsiMagnet: "psi_magnet",
} as const;
export type NessSpecialType =
  (typeof NessSpecialType)[keyof typeof NessSpecialType];

export function getNessSpecialType(
  characterId: number,
  actionStateId: number,
): NessSpecialType | null {
  if (!isNessLike(characterId)) return null;
  // Neutral-B: PK Fire (SpecialN 0x0e2, SpecialAirN 0x0e3) - rendered via
  // recorded Weapon object (WPKind.PKFire).
  if (actionStateId === 0x0e2 || actionStateId === 0x0e3) {
    return null;
  }
  // Up-B: PK Thunder rocket / jibaku (SpecialHiJibaku 0x0e7, SpecialAirHiJibaku 0x0ec)
  if (actionStateId === 0x0e7 || actionStateId === 0x0ec) {
    return NessSpecialType.PkThunderRocket;
  }
  // Up-B: PK Thunder charge / guide (SpecialHiStart 0x0e4, SpecialHiHold 0x0e5,
  // SpecialAirHiStart 0x0e8, SpecialAirHiHold 0x0e9)
  if (
    actionStateId === 0x0e4 ||
    actionStateId === 0x0e5 ||
    actionStateId === 0x0e8 ||
    actionStateId === 0x0e9
  ) {
    return NessSpecialType.PkThunderCharge;
  }
  // Down-B: PSI Magnet (SpecialLwStart..SpecialAirLwEnd, 0x0ed..0x0f4)
  if (actionStateId >= 0x0ed && actionStateId <= 0x0f4) {
    return NessSpecialType.PsiMagnet;
  }
  return null;
}

export const MarioSpecialType = {
  SuperJumpPunch: "super_jump_punch",
  Tornado: "tornado",
} as const;
export type MarioSpecialType =
  (typeof MarioSpecialType)[keyof typeof MarioSpecialType];

export function getMarioSpecialType(
  characterId: number,
  actionStateId: number,
): MarioSpecialType | null {
  if (!isMarioLike(characterId) && !isLuigiLike(characterId)) {
    return null;
  }
  // Neutral-B: Fireball (SpecialN 0x0df, SpecialAirN 0x0e0) - rendered via
  // recorded Weapon object (WPKind.Fireball).
  if (actionStateId === 0x0df || actionStateId === 0x0e0) {
    return null;
  }
  // Up-B: Super Jump Punch (SpecialHi 0x0e1, SpecialAirHi 0x0e2)
  if (actionStateId === 0x0e1 || actionStateId === 0x0e2) {
    return MarioSpecialType.SuperJumpPunch;
  }
  // Down-B: Mario Tornado / Luigi Cyclone (SpecialLw 0x0e3, SpecialAirLw 0x0e4)
  if (actionStateId === 0x0e3 || actionStateId === 0x0e4) {
    return MarioSpecialType.Tornado;
  }
  return null;
}

export const SamusSpecialType = {
  ChargeShotStartup: "charge_shot_startup",
  ChargeShot: "charge_shot",
  ChargeShotFire: "charge_shot_fire",
  ScrewAttack: "screw_attack",
} as const;
export type SamusSpecialType =
  (typeof SamusSpecialType)[keyof typeof SamusSpecialType];

export function getSamusSpecialType(
  characterId: number,
  actionStateId: number,
): SamusSpecialType | null {
  if (!isSamusLike(characterId)) return null;
  // Neutral-B: Charge Shot startup (SpecialNStart 0x0de, SpecialAirNStart 0x0e1)
  if (actionStateId === 0x0de || actionStateId === 0x0e1) {
    return SamusSpecialType.ChargeShotStartup;
  }
  // Neutral-B: Charge Shot charging loop (SpecialNLoop 0x0df)
  if (actionStateId === 0x0df) {
    return SamusSpecialType.ChargeShot;
  }
  // Neutral-B: Charge Shot fire (SpecialNEnd 0x0e0, SpecialAirNEnd 0x0e2)
  if (actionStateId === 0x0e0 || actionStateId === 0x0e2) {
    return SamusSpecialType.ChargeShotFire;
  }
  // Up-B: Screw Attack (SpecialHi 0x0e3, SpecialAirHi 0x0e4)
  if (actionStateId === 0x0e3 || actionStateId === 0x0e4) {
    return SamusSpecialType.ScrewAttack;
  }
  // Down-B: Bomb (SpecialLw 0x0e5, SpecialAirLw 0x0e6) - rendered via
  // recorded Weapon object (WPKind.SamusBomb).
  if (actionStateId === 0x0e5 || actionStateId === 0x0e6) {
    return null;
  }
  return null;
}

export const LinkSpecialType = {
  SpinAttack: "spin_attack",
  Bomb: "bomb",
} as const;
export type LinkSpecialType =
  (typeof LinkSpecialType)[keyof typeof LinkSpecialType];

export function getLinkSpecialType(
  characterId: number,
  actionStateId: number,
): LinkSpecialType | null {
  if (!isLinkLike(characterId)) return null;
  // Up-B: Spin Attack (SpecialHi 0x0e2, SpecialHiEnd 0x0e3, SpecialAirHi 0x0e4)
  if (actionStateId >= 0x0e2 && actionStateId <= 0x0e4) {
    return LinkSpecialType.SpinAttack;
  }
  // Neutral-B: Boomerang (SpecialN..SpecialAirNEmpty, 0x0e5..0x0ea) - rendered via
  // recorded Weapon object (WPKind.Boomerang).
  if (actionStateId >= 0x0e5 && actionStateId <= 0x0ea) {
    return null;
  }
  // Down-B: Bomb pull (SpecialLw 0x0eb, SpecialAirLw 0x0ec) and shared item throw (0x074)
  if (
    actionStateId === 0x0eb ||
    actionStateId === 0x0ec ||
    actionStateId === 0x074
  ) {
    return LinkSpecialType.Bomb;
  }
  return null;
}

export const KirbySpecialType = {
  Inhale: "inhale",
  FinalCutter: "final_cutter",
  Stone: "stone",
} as const;
export type KirbySpecialType =
  (typeof KirbySpecialType)[keyof typeof KirbySpecialType];

export function getKirbySpecialType(
  characterId: number,
  actionStateId: number,
): KirbySpecialType | null {
  if (!isKirbyCharacter(characterId)) return null;
  // Up-B: Final Cutter (SpecialHi..SpecialAirHiFall, 0x100..0x103)
  if (actionStateId >= 0x100 && actionStateId <= 0x103) {
    return KirbySpecialType.FinalCutter;
  }
  // Down-B: Stone (SpecialLwStart..SpecialAirLwEnd, 0x104..0x10c)
  if (actionStateId >= 0x104 && actionStateId <= 0x10c) {
    return KirbySpecialType.Stone;
  }
  // Neutral-B: Inhale (SpecialNStart..SpecialAirNCopy, 0x10d..0x11e)
  if (actionStateId >= 0x10d && actionStateId <= 0x11e) {
    return KirbySpecialType.Inhale;
  }
  return null;
}

export const JigglypuffSpecialType = {
  Pound: "pound",
  Sing: "sing",
  Rest: "rest",
} as const;
export type JigglypuffSpecialType =
  (typeof JigglypuffSpecialType)[keyof typeof JigglypuffSpecialType];

export function getJigglypuffSpecialType(
  characterId: number,
  actionStateId: number,
): JigglypuffSpecialType | null {
  if (!isJigglypuffCharacter(characterId)) return null;
  // Neutral-B: Pound (SpecialN 0x0e6, SpecialAirN 0x0e7)
  if (actionStateId === 0x0e6 || actionStateId === 0x0e7) {
    return JigglypuffSpecialType.Pound;
  }
  // Up-B: Sing (SpecialHi 0x0e8, SpecialAirHi 0x0e9)
  if (actionStateId === 0x0e8 || actionStateId === 0x0e9) {
    return JigglypuffSpecialType.Sing;
  }
  // Down-B: Rest (SpecialLw 0x0ea, SpecialAirLw 0x0eb)
  if (actionStateId === 0x0ea || actionStateId === 0x0eb) {
    return JigglypuffSpecialType.Rest;
  }
  return null;
}
