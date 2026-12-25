/** Shapes, sizes and boundaries for apps that draw a replay. They are not for judging play. */
export {
  AttackType,
  AttackDirection,
  getAttackInfo,
  canAngleAttack,
  type AttackInfo,
} from "./attacks.js";
export {
  CHARGE_SHOT_FULL_CHARGE_SCALE,
  CHARGE_SHOT_LEVEL_SCALES,
  isSamusBombObject,
  isBombObject,
  extractBombExplosions,
  extractSamusBombExplosions,
  type BombExplosionEvent,
} from "./bombEvents.js";
export {
  VARIANT_TO_BASE_ID,
  characterSize,
  type CharacterSize,
} from "./characterSizes.js";
export {
  isMarioLike,
  isLuigiLike,
  isDonkeyKongLike,
  isSamusLike,
  isLinkLike,
  isNessLike,
  isLucasCharacter,
  isBowserCharacter,
  isFoxLike,
  FoxSpecialType,
  getFoxSpecialType,
  getFoxFlightAngle,
  isFalconCharacter,
  FalconSpecialType,
  getFalconSpecialType,
  PikachuSpecialType,
  getPikachuSpecialType,
  YoshiSpecialType,
  getYoshiSpecialType,
  DKSpecialType,
  getDKSpecialType,
  NessSpecialType,
  getNessSpecialType,
  MarioSpecialType,
  getMarioSpecialType,
  SamusSpecialType,
  getSamusSpecialType,
  LinkSpecialType,
  getLinkSpecialType,
  KirbySpecialType,
  getKirbySpecialType,
  JigglypuffSpecialType,
  getJigglypuffSpecialType,
} from "./characterSpecials.js";
export { recoveryZoneBoundary } from "./edgeGuard.js";
export {
  isEggThrowObject,
  extractEggExplosions,
  type EggExplosionEvent,
} from "./eggEvents.js";
export {
  isHeavyItem,
  isItemHiddenAction,
  getHeldItemPlacement,
  getItemWorldPosition,
  shouldDrawSyntheticHeldItem,
  shouldDrawLinkSpecial,
  type HeldItemPlacement,
} from "./heldItems.js";
export {
  LEDGE_GRAB_FADE_FRAMES,
  computeLedgeGrabCandidates,
  type LedgeGrabCandidate,
} from "./ledgeGrab.js";
export {
  ledgeGrabOffset,
  LEDGE_GRAB_ZONE_WIDTH,
  LEDGE_GRAB_PROXIMITY,
  type LedgeGrabOffset,
} from "./ledgeGrabRange.js";
export {
  extractAllQuickAttackPaths,
  type QuickAttackPath,
} from "./quickAttack.js";
export {
  STAGE_IDS,
  stageDataName,
  stageData,
  type StageLineKind,
  type StageLine,
  type StageData,
} from "./stageData.js";
export {
  DREAM_LAND_STAGE_ID,
  hasDreamLandLayout,
  hasDreamLandGround,
  DREAM_LAND_SIDE_PLATFORM_GAP,
  stageGeometry,
  stageLedges,
  DREAM_LAND_BLAST_ZONE,
  stageBlastZone,
  supportsNeutralAnalysis,
  DREAM_LAND_HEATMAP_BOUNDS,
  stageHeatmapBounds,
  DREAM_LAND_LEFT_SLOPE,
  DREAM_LAND_RIGHT_SLOPE,
  DREAM_LAND_BODY_POLYGON,
  stageSlopes,
  type PlatformSpec,
  type LedgePoint,
  type BlastZoneSpec,
  type StageHeatmapBounds,
  type StageVertex,
  type StageSlopes,
} from "./stageGeometry.js";
