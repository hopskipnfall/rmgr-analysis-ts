import type { PortIndex } from "@hopskipnfall/rmgr";
import type { AttackDistribution } from "./attackLog.js";
import type { MatchDetails } from "./matchDetails.js";
import type { MicroStatCounts } from "./microStats.js";
import { NeutralOpeningReason } from "./neutralHits.js";
import type { PortStats } from "./playByPlay.js";
import type { OpeningMoveCounts, OpeningReasonCounts } from "./gameStats.js";
import { supportsNeutralAnalysis } from "./stageGeometry.js";

/** One match and the player in it to follow. An `analyzeMatch` result plus a port fits. */
export interface GameToCombine {
  readonly match: MatchDetails;
  readonly stats?: Partial<Record<PortIndex, PortStats>>;
  readonly port: PortIndex;
}

/**
 * One player's counts summed over many matches, as plain JSON data. "Analysed" matches are those
 * with stats on a stage with neutral analysis; counts that need the stage come from those only.
 */
export interface CombinedStats {
  /** 1v1 matches the followed port played in. */
  readonly totalGames: number;
  /** Entries left out: not 1v1, or the port did not play. */
  readonly skippedGames: number;
  readonly analysedGames: number;
  /** Matches with uneven stock starts count as neither a win nor a loss. */
  readonly wins: number;
  readonly losses: number;
  /** Frames across the analysed matches. */
  readonly totalFrames: number;

  readonly recoverySuccesses: number;
  readonly recoveryTotal: number;
  readonly edgeGuardEffectivenessSum: number;
  readonly edgeGuardEffectivenessCount: number;
  /** The opponent's recoveries, and how many of them failed. */
  readonly edgeGuardConversionKills: number;
  readonly edgeGuardConversionTotal: number;
  readonly ledgeGetupSuccesses: number;
  readonly ledgeGetupTotal: number;
  readonly ledgeTrapSuccesses: number;
  readonly ledgeTrapTotal: number;
  readonly angelAvoidSuccesses: number;
  readonly angelAvoidTotal: number;
  readonly neutralHitsLanded: number;
  readonly stocksTaken: number;

  readonly openingsWon: number;
  readonly openingsLost: number;
  readonly openingsWonByReason: OpeningReasonCounts;
  readonly openingsLostByReason: OpeningReasonCounts;
  readonly openingsWonByMove: OpeningMoveCounts;
  readonly openingsLostByMove: OpeningMoveCounts;
  readonly openingsWonByReversal: number;
  readonly openingsLostByReversal: number;
  readonly damageDealtOnOpenings: number;
  readonly damageLeakOnOpenings: number;
  readonly openingsConvertedToKill: number;

  /** Combos that killed, with their hits and damage added up. */
  readonly killCombos: number;
  readonly killComboHits: number;
  readonly killComboDamage: number;

  readonly zCancelSuccesses: number;
  readonly zCancelAttempts: number;

  /** From analysed matches only: elsewhere an attack's role is only partly known. */
  readonly attacks: Required<AttackDistribution>;
  readonly microStats: MicroStatCounts;
}

/** Percentages are 0-100. Anything with nothing to divide by is null. */
export interface DerivedRates extends CombinedStats {
  readonly winRatePct: number | null;
  readonly recoveryPct: number | null;
  /** Average Edge Guard Effectiveness score (-50..100). */
  readonly edgeGuardEffectivenessAvg: number | null;
  readonly edgeGuardConversionPct: number | null;
  readonly ledgeGetupPct: number | null;
  readonly ledgeTrapPct: number | null;
  readonly angelAvoidPct: number | null;
  readonly neutralHitsPerStock: number | null;
  /** Share of all openings that this player won. */
  readonly openingShare: number | null;
  readonly reversalWonPct: number | null;
  readonly reversalLostPct: number | null;
  readonly damagePerOpening: number | null;
  readonly leakPerOpening: number | null;
  readonly conversionToKillPct: number | null;
  readonly zCancelPct: number | null;
  /** Minutes of analysed play. */
  readonly totalMinutes: number;
  /** Openings by either player. */
  readonly openingsPerMinute: number | null;
}

export interface ReasonDifferential {
  readonly reason: NeutralOpeningReason;
  readonly wonPct: number | null;
  readonly lostPct: number | null;
  /** wonPct - lostPct. Positive favours the followed player. */
  readonly differential: number | null;
}

const FRAMES_PER_MINUTE = 60 * 60;

const REASON_ORDER: readonly NeutralOpeningReason[] = [
  NeutralOpeningReason.WhiffPunish,
  NeutralOpeningReason.StuffedStartup,
  NeutralOpeningReason.UnsafeHit,
  NeutralOpeningReason.MissedZCancel,
  NeutralOpeningReason.ShieldPressure,
  NeutralOpeningReason.ShieldPunish,
  NeutralOpeningReason.RollPunish,
  NeutralOpeningReason.LandingLag,
  NeutralOpeningReason.LedgePunish,
  NeutralOpeningReason.TechChase,
  NeutralOpeningReason.JumpPunish,
  NeutralOpeningReason.AirHit,
  NeutralOpeningReason.StandingHit,
  NeutralOpeningReason.Trade,
  NeutralOpeningReason.Reversal,
  NeutralOpeningReason.Unknown,
];

function emptyStats(): CombinedStats {
  return {
    totalGames: 0,
    skippedGames: 0,
    analysedGames: 0,
    wins: 0,
    losses: 0,
    totalFrames: 0,
    recoverySuccesses: 0,
    recoveryTotal: 0,
    edgeGuardEffectivenessSum: 0,
    edgeGuardEffectivenessCount: 0,
    edgeGuardConversionKills: 0,
    edgeGuardConversionTotal: 0,
    ledgeGetupSuccesses: 0,
    ledgeGetupTotal: 0,
    ledgeTrapSuccesses: 0,
    ledgeTrapTotal: 0,
    angelAvoidSuccesses: 0,
    angelAvoidTotal: 0,
    neutralHitsLanded: 0,
    stocksTaken: 0,
    openingsWon: 0,
    openingsLost: 0,
    openingsWonByReason: {},
    openingsLostByReason: {},
    openingsWonByMove: {},
    openingsLostByMove: {},
    openingsWonByReversal: 0,
    openingsLostByReversal: 0,
    damageDealtOnOpenings: 0,
    damageLeakOnOpenings: 0,
    openingsConvertedToKill: 0,
    killCombos: 0,
    killComboHits: 0,
    killComboDamage: 0,
    zCancelSuccesses: 0,
    zCancelAttempts: 0,
    attacks: { neutral: {}, combo: {}, finisher: {}, other: {} },
    microStats: {},
  };
}

interface Counts {
  readonly [key: string]: number | Counts | undefined;
}

/** Adds two nested records of numbers, key by key. */
function addCounts(a: Counts, b: Counts): Counts {
  const sum: Record<string, number | Counts | undefined> = { ...a };
  for (const [key, value] of Object.entries(b)) {
    const before = sum[key];
    if (typeof value === "number") {
      sum[key] = ((before as number | undefined) ?? 0) + value;
    } else if (value !== undefined) {
      sum[key] = addCounts((before as Counts | undefined) ?? {}, value);
    }
  }
  return sum;
}

export function mergeStats(a: CombinedStats, b: CombinedStats): CombinedStats {
  return addCounts(
    a as unknown as Counts,
    b as unknown as Counts,
  ) as unknown as CombinedStats;
}

function statsForGame({ match, stats, port }: GameToCombine): CombinedStats {
  const empty = emptyStats();
  const opponent = match.players.find((p) => p.port !== port);
  if (
    match.players.length !== 2 ||
    !match.players.some((p) => p.port === port) ||
    !opponent
  ) {
    return { ...empty, skippedGames: 1 };
  }

  const decided = !match.unevenStockStart;
  const result: CombinedStats = {
    ...empty,
    totalGames: 1,
    wins: decided && match.winnerPort === port ? 1 : 0,
    losses: decided && match.winnerPort === opponent.port ? 1 : 0,
  };

  const own = stats?.[port];
  if (!own) return result;
  const analysed = supportsNeutralAnalysis(match.stageId);
  const combos = own.combosList ?? [];
  const anyStage: CombinedStats = {
    ...result,
    angelAvoidSuccesses: own.angelAvoidSuccesses,
    angelAvoidTotal: own.angelAvoidSituations,
    killCombos: own.killCombos ?? 0,
    killComboHits: combos.reduce((n, c) => n + c.hitCount, 0),
    killComboDamage: combos.reduce(
      (n, c) => n + c.endDamage - c.startDamage,
      0,
    ),
    zCancelSuccesses: own.zCancelSuccesses ?? 0,
    zCancelAttempts: own.zCancelAttempts ?? 0,
    microStats: own.microStats ?? {},
  };
  if (!analysed) return anyStage;

  const theirs = stats?.[opponent.port];
  const theirRecoveries = theirs?.recoverySituations ?? 0;
  return {
    ...anyStage,
    analysedGames: 1,
    totalFrames: match.frameCount,
    recoverySuccesses: own.recoverySuccesses ?? 0,
    recoveryTotal: own.recoverySituations ?? 0,
    edgeGuardEffectivenessSum: own.edgeGuardEffectivenessSum ?? 0,
    edgeGuardEffectivenessCount: own.edgeGuardEffectivenessCount ?? 0,
    edgeGuardConversionKills:
      theirRecoveries - (theirs?.recoverySuccesses ?? 0),
    edgeGuardConversionTotal: theirRecoveries,
    ledgeGetupSuccesses: own.ledgeGetupSuccesses ?? 0,
    ledgeGetupTotal: own.ledgeGetupSituations ?? 0,
    ledgeTrapSuccesses: own.ledgeTrapSuccesses ?? 0,
    ledgeTrapTotal: own.ledgeTrapSituations ?? 0,
    neutralHitsLanded: own.neutralHitsLanded ?? 0,
    stocksTaken: own.stocksTaken ?? 0,
    openingsWon: own.openingsWon ?? 0,
    openingsLost: own.openingsLost ?? 0,
    openingsWonByReason: own.openingsWonByReason ?? {},
    openingsLostByReason: own.openingsLostByReason ?? {},
    openingsWonByMove: own.openingsWonByMove ?? {},
    openingsLostByMove: own.openingsLostByMove ?? {},
    openingsWonByReversal: own.openingsWonByReversal ?? 0,
    openingsLostByReversal: own.openingsLostByReversal ?? 0,
    damageDealtOnOpenings: own.damageDealtOnOpenings ?? 0,
    damageLeakOnOpenings: own.damageLeakOnOpenings ?? 0,
    openingsConvertedToKill: own.openingsConvertedToKill ?? 0,
    attacks: { ...empty.attacks, ...own.attacks },
  };
}

/** Sums one player's counts over matches. Results can be added with `mergeStats`. */
export function combineStats(games: Iterable<GameToCombine>): CombinedStats {
  let total = emptyStats();
  for (const game of games) total = mergeStats(total, statsForGame(game));
  return total;
}

const ratio = (num: number, den: number): number | null =>
  den > 0 ? num / den : null;

const percent = (num: number, den: number): number | null =>
  den > 0 ? (num / den) * 100 : null;

export function computeRates(s: CombinedStats): DerivedRates {
  const totalMinutes = s.totalFrames / FRAMES_PER_MINUTE;
  return {
    ...s,
    winRatePct: percent(s.wins, s.wins + s.losses),
    recoveryPct: percent(s.recoverySuccesses, s.recoveryTotal),
    edgeGuardEffectivenessAvg: ratio(
      s.edgeGuardEffectivenessSum,
      s.edgeGuardEffectivenessCount,
    ),
    edgeGuardConversionPct: percent(
      s.edgeGuardConversionKills,
      s.edgeGuardConversionTotal,
    ),
    ledgeGetupPct: percent(s.ledgeGetupSuccesses, s.ledgeGetupTotal),
    ledgeTrapPct: percent(s.ledgeTrapSuccesses, s.ledgeTrapTotal),
    angelAvoidPct: percent(s.angelAvoidSuccesses, s.angelAvoidTotal),
    neutralHitsPerStock: ratio(s.neutralHitsLanded, s.stocksTaken),
    openingShare: percent(s.openingsWon, s.openingsWon + s.openingsLost),
    reversalWonPct: percent(s.openingsWonByReversal, s.openingsWon),
    reversalLostPct: percent(s.openingsLostByReversal, s.openingsLost),
    damagePerOpening: ratio(s.damageDealtOnOpenings, s.openingsWon),
    leakPerOpening: ratio(s.damageLeakOnOpenings, s.openingsWon),
    conversionToKillPct: percent(s.openingsConvertedToKill, s.openingsWon),
    zCancelPct: percent(s.zCancelSuccesses, s.zCancelAttempts),
    totalMinutes,
    openingsPerMinute: ratio(s.openingsWon + s.openingsLost, totalMinutes),
  };
}

/**
 * For each way of opening someone up, its share of the openings won against its share of those
 * lost.
 */
export function computeReasonDifferentials(
  s: CombinedStats,
): ReasonDifferential[] {
  return REASON_ORDER.map((reason) => {
    const wonPct = percent(s.openingsWonByReason[reason] ?? 0, s.openingsWon);
    const lostPct = percent(
      s.openingsLostByReason[reason] ?? 0,
      s.openingsLost,
    );
    const differential =
      wonPct !== null && lostPct !== null ? wonPct - lostPct : null;
    return { reason, wonPct, lostPct, differential };
  });
}
