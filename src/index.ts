/** The library's main entry point: whole matches, many matches, and where fighters are. */
export { ANALYSIS_VERSION } from "./analysisVersion.js";
export { improveComboMeter } from "./comboMeter.js";
export { assignItemHolders } from "./itemHolders.js";
export { readReplay } from "./correctReplay.js";
export {
  UnsupportedReason,
  AnalysisPart,
  PlayEventKind,
  EdgeGuardOutcome,
  LedgeTrapOutcome,
  ComboGapSource,
  analyzeMatch,
  type PartSupport,
  type FighterSupport,
  type MatchSupport,
  type AnalyzeMatchOptions,
  type NeutralHitPlay,
  type ComboPlay,
  type EdgeGuardPlay,
  type LedgeTrapPlay,
  type StockLossPlay,
  type StockFinisher,
  type HitDIPlay,
  type ComboGapPlay,
  type AerialLandingPlay,
  type PlayEvent,
  type PortStats,
  type MatchAnalysis,
  type DesyncResult,
} from "./playByPlay.js";
export {
  describeMatch,
  type MatchPlayer,
  type MatchDetails,
} from "./matchDetails.js";
export { formatFor, type Rules } from "./matchFormat.js";
export {
  mergeStats,
  combineStats,
  computeRates,
  computeReasonDifferentials,
  type GameToCombine,
  type CombinedStats,
  type DerivedRates,
  type ReasonDifferential,
} from "./combineStats.js";
export {
  isInRecoveryPosition,
  isRecovering,
  getStagePosition,
  type StagePosition,
} from "./position.js";
export {
  getSurfaces,
  getLedges,
  surfaceBelow,
  distanceToLedge,
  distanceToBlastZone,
  type StageSurface,
  type SurfacePoint,
  type LedgeDistance,
  type BlastZoneSide,
  type BlastZoneDistance,
} from "./stageSurfaces.js";
export {
  stageBlastZone,
  supportsNeutralAnalysis,
  type LedgePoint,
  type BlastZoneSpec,
  type StageVertex,
} from "./stageGeometry.js";
export { STAGE_IDS, stageDataName } from "./stageData.js";
export {
  type OpeningReasonCounts,
  type OpeningMoveCounts,
  type KillComboSummary,
  type RawCounters,
} from "./gameStats.js";
export {
  AttackMoveId,
  AttackResult,
  AttackRole,
  FinishKind,
  attackDistribution,
  type Attack,
  type AttackCounts,
  type AttackDistribution,
} from "./attackLog.js";
export {
  AerialLandingOutcome,
  type AerialMoveId,
  type AerialLanding,
} from "./aerialLandings.js";
export { DeathDirection } from "./actionStates.js";
export { SituationCategory } from "./classifiedSituations.js";
export { DesyncSignal, type DesyncVerdict } from "./desyncHeuristic.js";
export { DICardinalDirection, DIRelativeDirection } from "./di.js";
export { type AdvantageSpan } from "./matchTimeline.js";
export { MicroStatId, type MicroStatCounts } from "./microStats.js";
export {
  NeutralOpeningReason,
  NeutralOpeningZone,
  NeutralInteractionOutcome,
} from "./neutralHits.js";
export { NeutralMoveId } from "./neutralMoves.js";
export { RecoveryVerdict } from "./recoveryHeuristics.js";
