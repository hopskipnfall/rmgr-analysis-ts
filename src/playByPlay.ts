import {
  getSeatedPorts,
  type PortIndex,
  type Replay,
} from "@hopskipnfall/rmgr";
import {
  getDeathDirection,
  isDeadState,
  type DeathDirection,
} from "./actionStates.js";
import {
  computeAerialLandings,
  hasTimedZCancel,
  supportsAerialLandings,
  type AerialLanding,
} from "./aerialLandings.js";
import {
  computeAttacks,
  type Attack,
  type AttackMoveId,
  type FinishKind,
} from "./attackLog.js";
import { ANALYSIS_VERSION } from "./analysisVersion.js";
import {
  computeClassifiedSituations,
  type SituationCategory,
} from "./classifiedSituations.js";
import {
  computeComboEscapeGaps,
  computeCombos,
  computeRollEscapeGaps,
  countAttacks,
  type ComboEscapeGap,
} from "./combos.js";
import { AnalysisInputStatus, analysisInput } from "./controllerInput.js";
import {
  assessDesync,
  DESYNC_MIN_FRAMES,
  isVanillaSmash64,
  type DesyncAssessment,
} from "./desyncHeuristic.js";
import {
  extractAllHitsWithDI,
  type DICardinalDirection,
  type DIRelativeDirection,
} from "./di.js";
import { jumpsAtRecoveryStart } from "./edgeGuardSituations.js";
import { computeRawCountersForPort, type RawCounters } from "./gameStats.js";
import { computeLedgeTrapEvents } from "./ledgeTrap.js";
import { describeMatch, type MatchDetails } from "./matchDetails.js";
import { lastStockLossUnrecorded } from "./matchEnd.js";
import {
  computeAdvantageTimeline,
  findStockLossFrames,
  type AdvantageSpan,
} from "./matchTimeline.js";
import {
  computeNeutralHitEvents,
  type NeutralHitEvent,
} from "./neutralHits.js";
import { SUPPORTED_CHARACTERS, RecoveryVerdict } from "./recoveryHeuristics.js";
import { supportsNeutralAnalysis } from "./stageGeometry.js";
import { LedgeTrapEventKind } from "./ledgeTrap.js";

/** Why a part of the analysis does not apply to a match. */
export const UnsupportedReason = {
  Not1v1: "not-1v1",
  Stage: "stage",
  Fighter: "fighter",
  Game: "game",
  Settings: "settings",
  TooShort: "too-short",
  /** Neither player's game input is known: a CPU, or a Remix D-pad setting. */
  Input: "input",
} as const;
export type UnsupportedReason =
  (typeof UnsupportedReason)[keyof typeof UnsupportedReason];

export type PartSupport =
  | { readonly supported: true }
  | { readonly supported: false; readonly reason: UnsupportedReason };

/** Whether a part applies, and to which players, by the fighter they use. */
export type FighterSupport =
  | { readonly supported: true; readonly ports: readonly PortIndex[] }
  | { readonly supported: false; readonly reason: UnsupportedReason };

export interface MatchSupport {
  readonly neutralHits: PartSupport;
  readonly edgeGuards: PartSupport;
  readonly ledgeTraps: PartSupport;
  readonly combos: PartSupport;
  readonly comboGaps: PartSupport;
  readonly stockLosses: PartSupport;
  readonly stats: PartSupport;
  /** The desync check is validated only for Smash 64 itself, 1v1, 30 s or longer. */
  readonly desync: PartSupport;
  /** The reachability verdicts on edge guards, for the recovering fighters in `ports`. */
  readonly recoveryVerdicts: FighterSupport;
  /** Aerial landings and the Z-cancel counters, for the fighters in `ports`. */
  readonly aerialLandings: FighterSupport;
  /** `attacks`. What needs the timeline is left out of them on other stages. */
  readonly attacks: PartSupport;
  readonly timeline: PartSupport;
  /** `"hit-di"` events, for hits taken by the players in `ports`. */
  readonly di: FighterSupport;
}

/** The parts of the analysis that `analyzeMatch` can be asked for. */
export const AnalysisPart = {
  NeutralHits: "neutral-hits",
  Combos: "combos",
  ComboGaps: "combo-gaps",
  EdgeGuards: "edge-guards",
  LedgeTraps: "ledge-traps",
  StockLosses: "stock-losses",
  AerialLandings: "aerial-landings",
  HitDI: "hit-di",
  Attacks: "attacks",
  Timeline: "timeline",
  Stats: "stats",
  Desync: "desync",
} as const;
export type AnalysisPart = (typeof AnalysisPart)[keyof typeof AnalysisPart];

export interface AnalyzeMatchOptions {
  /** What to work out. Everything if absent; only `match` and `supported` if empty. */
  readonly parts?: readonly AnalysisPart[];
}

export const PlayEventKind = {
  NeutralHit: "neutral-hit",
  Combo: "combo",
  EdgeGuard: "edge-guard",
  LedgeTrap: "ledge-trap",
  StockLoss: "stock-loss",
  ComboGap: "combo-gap",
  AerialLanding: "aerial-landing",
  HitDI: "hit-di",
} as const;
export type PlayEventKind = (typeof PlayEventKind)[keyof typeof PlayEventKind];

/** How an edge guard ended, from the recovering player's side. */
export const EdgeGuardOutcome = {
  RecoverySuccess: "recovery-success",
  RecoveryFailure: "recovery-failure",
  /** The match ended before the recovering player's fate was known. */
  Unresolved: "unresolved",
} as const;
export type EdgeGuardOutcome =
  (typeof EdgeGuardOutcome)[keyof typeof EdgeGuardOutcome];

/** How a ledge trap ended, from the ledge player's side. */
export const LedgeTrapOutcome = {
  GetupSuccess: "getup-success",
  GetupFailure: "getup-failure",
  /** The match ended with neither losing a stock. */
  Unresolved: "unresolved",
} as const;
export type LedgeTrapOutcome =
  (typeof LedgeTrapOutcome)[keyof typeof LedgeTrapOutcome];

export const ComboGapSource = {
  /** Between two combos. */
  Combo: "combo",
  /** After a roll, before getting hit. */
  Roll: "roll",
} as const;
export type ComboGapSource =
  (typeof ComboGapSource)[keyof typeof ComboGapSource];

interface EventSpan {
  /** Indices into `replay.frames`, both inclusive. */
  readonly startFrameIndex: number;
  readonly endFrameIndex: number;
}

/** One neutral opening and the exchange that followed it. */
export interface NeutralHitPlay
  extends
    EventSpan,
    Omit<
      NeutralHitEvent,
      "kind" | "frame" | "frameIndex" | "endFrame" | "endFrameIndex"
    > {
  readonly kind: typeof PlayEventKind.NeutralHit;
}

/** A true combo: the combo meter never reset. */
export interface ComboPlay extends EventSpan {
  readonly kind: typeof PlayEventKind.Combo;
  readonly attackerPort: PortIndex;
  readonly victimPort: PortIndex;
  /** The last frame the victim was still being comboed; a kill ends later, at `endFrameIndex`. */
  readonly comboEndFrameIndex: number;
  /** Hits on the combo meter. */
  readonly hitCount: number;
  /** Attacks thrown, counting a multi-hit attack once. */
  readonly attackCount: number;
  readonly startDamage: number;
  readonly endDamage: number;
  readonly damageDealt: number;
  readonly killed: boolean;
}

/**
 * One edge-guard situation. It is also the recovery: `recoveringPort` recovers while
 * `edgeGuardingPort` guards.
 */
export interface EdgeGuardPlay extends EventSpan {
  readonly kind: typeof PlayEventKind.EdgeGuard;
  readonly recoveringPort: PortIndex;
  readonly edgeGuardingPort: PortIndex;
  readonly outcome: EdgeGuardOutcome;
  readonly category: SituationCategory;
  /** Whether the stage or ledge could be reached from the start. Absent if not computed. */
  readonly entryVerdict?: RecoveryVerdict;
  /** Where the recovering fighter was at the start, in world units. */
  readonly startX: number;
  readonly startY: number;
  /** Jumps they had left at the start. Absent if the replay does not record it. */
  readonly jumpsRemaining?: number;
  /** Their damage at the start. */
  readonly recoveringDamage: number;
  /** The same, after a jump during the situation. Absent if there was none. */
  readonly jumpVerdict?: RecoveryVerdict;
  /** Damage the edge guarder dealt during the situation. */
  readonly damageDealt: number;
  readonly edgeGuarderHeldLedge: boolean;
  readonly edgeGuarderWasHit: boolean;
  /** Absent when unresolved. */
  readonly missedLedgeHog?: boolean;
  /** Absent when unresolved. */
  readonly accidentalSave?: boolean;
}

/** One ledge trap. It is also the getup: `ledgePort` gets up while `trapPort` traps. */
export interface LedgeTrapPlay extends EventSpan {
  readonly kind: typeof PlayEventKind.LedgeTrap;
  readonly ledgePort: PortIndex;
  readonly trapPort: PortIndex;
  readonly outcome: LedgeTrapOutcome;
  readonly damageAtEntry: number;
  readonly isUnder100: boolean;
}

export interface StockLossPlay extends EventSpan {
  readonly kind: typeof PlayEventKind.StockLoss;
  /** Who lost the stock. */
  readonly port: PortIndex;
  readonly opponentPort: PortIndex;
  /** Their damage when they died. */
  readonly damagePercent: number;
  /** Absent if the recording does not show the death, as is usual for the stock that ends a match. */
  readonly deathDirection?: DeathDirection;
  /**
   * The opponent's finisher that took this stock, if one did. Only present when
   * `AnalysisPart.Attacks` is asked for too.
   */
  readonly finisher?: StockFinisher;
}

export interface StockFinisher {
  readonly move: AttackMoveId;
  readonly startFrameIndex: number;
  readonly finish: FinishKind;
}

/** A damaging hit and what the victim's stick did during its hitlag. */
export interface HitDIPlay extends EventSpan {
  readonly kind: typeof PlayEventKind.HitDI;
  readonly attackerPort: PortIndex;
  readonly victimPort: PortIndex;
  readonly damageDealt: number;
  readonly startDamage: number;
  readonly endDamage: number;
  readonly hitlagFrames: number;
  readonly isElectric: boolean;
  /** DI inputs the game registered during hitlag. */
  readonly inputCount: number;
  readonly activationFrameIndices: readonly number[];
  /** How far DI moved them during hitlag, in world units. */
  readonly displacementX: number;
  readonly displacementY: number;
  readonly direction: DICardinalDirection;
  readonly directionFromAttacker: DIRelativeDirection;
}

/** Frames where the victim could have acted to get away. */
export interface ComboGapPlay extends EventSpan {
  readonly kind: typeof PlayEventKind.ComboGap;
  readonly attackerPort: PortIndex;
  readonly victimPort: PortIndex;
  readonly source: ComboGapSource;
  readonly actionableFrameIndices: readonly number[];
  readonly actionableFrameCount: number;
  /** Where the victim was on the first actionable frame. */
  readonly anchorWorldX: number;
  readonly anchorWorldY: number;
  readonly anchorFacingRight: boolean;
}

/** A landing in the middle of an aerial. */
export interface AerialLandingPlay
  extends EventSpan, Omit<AerialLanding, "frameIndex" | "endFrameIndex"> {
  readonly kind: typeof PlayEventKind.AerialLanding;
}

export type PlayEvent =
  | NeutralHitPlay
  | ComboPlay
  | EdgeGuardPlay
  | LedgeTrapPlay
  | StockLossPlay
  | ComboGapPlay
  | AerialLandingPlay
  | HitDIPlay;

/** The counters that need a stage with neutral analysis. */
const STAGE_COUNTERS = [
  "recoverySituations",
  "recoverySuccesses",
  "edgeGuardEffectivenessSum",
  "edgeGuardEffectivenessCount",
  "ledgeGetupSituations",
  "ledgeGetupSuccesses",
  "ledgeTrapSituations",
  "ledgeTrapSuccesses",
  "neutralHitsLanded",
  "stocksTaken",
  "openingsWon",
  "openingsLost",
  "openingsWonByReason",
  "openingsLostByReason",
  "openingsWonByMove",
  "openingsLostByMove",
  "openingsWonByReversal",
  "openingsLostByReversal",
  "damageDealtOnOpenings",
  "damageLeakOnOpenings",
  "openingsConvertedToKill",
] as const satisfies readonly (keyof RawCounters)[];

type StageCounter = (typeof STAGE_COUNTERS)[number];

/** RawCounters, without the stage counters on a stage that has no neutral analysis. */
export type PortStats = Omit<RawCounters, StageCounter> &
  Partial<Pick<RawCounters, StageCounter>>;

export interface MatchAnalysis {
  /** `ANALYSIS_VERSION` of the library that made this. */
  readonly analysisVersion: number;
  /** The parts that were asked for, supported or not. */
  readonly parts: readonly AnalysisPart[];
  readonly match: MatchDetails;
  readonly supported: MatchSupport;
  /** Sorted by `startFrameIndex`. */
  readonly events: readonly PlayEvent[];
  /** Every attack thrown, sorted by `startFrameIndex`. Absent unless the match is 1v1. */
  readonly attacks?: readonly Attack[];
  /** Who had the advantage, over the whole match. Absent without neutral analysis. */
  readonly timeline?: readonly AdvantageSpan[];
  /** Absent unless the match is 1v1. */
  readonly stats?: Partial<Record<PortIndex, PortStats>>;
  /** Whether the replay seems to have drifted from the original game. */
  readonly desync?: DesyncResult;
}

/** `assessDesync`'s answer for a replay it applies to. */
export type DesyncResult = Omit<
  Extract<DesyncAssessment, { applicable: true }>,
  "applicable"
>;

/** Drops `undefined` properties, so that the result is exactly what JSON would keep. */
function plain<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function matchSupport(replay: Replay): MatchSupport {
  const seated = getSeatedPorts(replay) as PortIndex[];
  const oneOnOne = seated.length === 2;
  const onStage = supportsNeutralAnalysis(replay.matchSettings?.stageId);
  const no = (reason: UnsupportedReason) =>
    ({ supported: false, reason }) as const;
  const anyMatch: PartSupport = oneOnOne
    ? { supported: true }
    : no(UnsupportedReason.Not1v1);
  const staged: PartSupport = !oneOnOne
    ? no(UnsupportedReason.Not1v1)
    : onStage
      ? { supported: true }
      : no(UnsupportedReason.Stage);
  const verdictPorts = seated.filter((port) =>
    SUPPORTED_CHARACTERS.has(replay.matchSettings?.characterId[port] ?? -1),
  );
  const landingPorts = seated.filter((port) =>
    supportsAerialLandings(replay, port),
  );
  const inputPorts = seated.filter((port) => hasKnownInput(replay, port));
  return {
    neutralHits: staged,
    edgeGuards: staged,
    ledgeTraps: staged,
    combos: anyMatch,
    comboGaps: anyMatch,
    stockLosses: anyMatch,
    stats: anyMatch,
    desync: !isVanillaSmash64(replay)
      ? no(UnsupportedReason.Game)
      : !oneOnOne
        ? no(UnsupportedReason.Not1v1)
        : replay.frames.length < DESYNC_MIN_FRAMES
          ? no(UnsupportedReason.TooShort)
          : { supported: true },
    recoveryVerdicts: !staged.supported
      ? staged
      : verdictPorts.length > 0
        ? { supported: true, ports: verdictPorts }
        : no(UnsupportedReason.Fighter),
    aerialLandings: !oneOnOne
      ? no(UnsupportedReason.Not1v1)
      : !hasTimedZCancel(replay)
        ? no(UnsupportedReason.Settings)
        : landingPorts.length > 0
          ? { supported: true, ports: landingPorts }
          : no(UnsupportedReason.Fighter),
    attacks: anyMatch,
    timeline: staged,
    di: !oneOnOne
      ? no(UnsupportedReason.Not1v1)
      : inputPorts.length > 0
        ? { supported: true, ports: inputPorts }
        : no(UnsupportedReason.Input),
  };
}

/** Whether the game-applied input of this port is recorded. */
function hasKnownInput(replay: Replay, port: PortIndex): boolean {
  // The last input: some older recordings hold the raw pad only before the match.
  for (let i = replay.frames.length - 1; i >= 0; i--) {
    const input = replay.frames[i]?.ports[port]?.input;
    if (input) {
      return analysisInput(replay, input).status === AnalysisInputStatus.Ok;
    }
  }
  return false;
}

function neutralHitPlays(replay: Replay): NeutralHitPlay[] {
  return computeNeutralHitEvents(replay).map((event) => ({
    ...event,
    // Events are positioned by index alone.
    frame: undefined,
    frameIndex: undefined,
    endFrame: undefined,
    startFrameIndex: event.frameIndex,
    endFrameIndex: event.endFrameIndex ?? event.frameIndex,
  }));
}

function comboPlays(replay: Replay): ComboPlay[] {
  return computeCombos(replay).map((c) => ({
    kind: PlayEventKind.Combo,
    startFrameIndex: c.startFrameIndex,
    endFrameIndex: c.endFrameIndex,
    comboEndFrameIndex: c.comboEndFrameIndex,
    attackerPort: c.attackerPort,
    victimPort: c.victimPort,
    hitCount: c.hitCount,
    attackCount: countAttacks(
      replay,
      c.attackerPort,
      c.victimPort,
      c.startFrameIndex,
      c.comboEndFrameIndex,
    ),
    startDamage: c.startDamage,
    endDamage: c.endDamage,
    damageDealt: c.damageDealt,
    killed: c.killed,
  }));
}

function edgeGuardPlays(replay: Replay): EdgeGuardPlay[] {
  return computeClassifiedSituations(replay).map((s) => {
    const { unresolved } = s;
    const verdict = (v: RecoveryVerdict | null) =>
      v === null || v === RecoveryVerdict.NotImplemented ? undefined : v;
    const start =
      replay.frames[s.enteredFrameIndex]!.ports[s.recoveringPort]!.state!;
    return {
      kind: PlayEventKind.EdgeGuard,
      startFrameIndex: s.enteredFrameIndex,
      endFrameIndex: s.resolutionFrameIndex,
      recoveringPort: s.recoveringPort,
      edgeGuardingPort: s.edgeGuardingPort,
      outcome: unresolved ? EdgeGuardOutcome.Unresolved : s.resolutionKind,
      category: s.category,
      startX: start.positionX,
      startY: start.positionY,
      jumpsRemaining: jumpsAtRecoveryStart(
        replay,
        s.recoveringPort,
        s.enteredFrameIndex,
      ),
      recoveringDamage: start.damagePercent,
      entryVerdict: verdict(s.entryVerdict),
      jumpVerdict: verdict(s.jumpVerdict),
      damageDealt: s.damageDealtByGuarder,
      edgeGuarderHeldLedge: s.edgeGuarderHeldLedge,
      edgeGuarderWasHit: s.edgeGuarderWasHit,
      missedLedgeHog: unresolved ? undefined : s.missedLedgeHogOpportunity,
      accidentalSave: unresolved ? undefined : s.possibleAccidentalSave,
    };
  });
}

function ledgeTrapPlays(replay: Replay): LedgeTrapPlay[] {
  const events = computeLedgeTrapEvents(replay);
  const plays: LedgeTrapPlay[] = [];
  // Entries and resolutions strictly alternate: one situation is open at a time.
  for (let i = 0; i + 1 < events.length; i += 2) {
    const entered = events[i]!;
    const resolution = events[i + 1]!;
    const { ledgePort, trapPort } = entered;
    const outcome: LedgeTrapPlay["outcome"] = resolution.unresolved
      ? LedgeTrapOutcome.Unresolved
      : resolution.kind === LedgeTrapEventKind.LedgeGetupSuccess
        ? LedgeTrapOutcome.GetupSuccess
        : LedgeTrapOutcome.GetupFailure;
    plays.push({
      kind: PlayEventKind.LedgeTrap,
      startFrameIndex: entered.frameIndex,
      endFrameIndex: resolution.frameIndex,
      ledgePort,
      trapPort,
      outcome,
      damageAtEntry: entered.damageAtEntry,
      isUnder100: entered.isUnder100,
    });
  }
  return plays;
}

/** The first frame of the death shown at `frameIndex`, or `frameIndex` itself if none is. */
function deathStart(
  replay: Replay,
  port: PortIndex,
  frameIndex: number,
): number {
  const dead = (i: number) => {
    const state = replay.frames[i]?.ports[port]?.state;
    return state !== undefined && isDeadState(state.actionStateId);
  };
  let start = frameIndex;
  // The last stock's loss is put on the last frame, which can be well after the death.
  if (dead(start)) while (dead(start - 1)) start--;
  return start;
}

function stockLossPlays(
  replay: Replay,
  attacks: readonly Attack[] | undefined,
): StockLossPlay[] {
  const seated = getSeatedPorts(replay) as PortIndex[];
  if (seated.length !== 2) return [];
  const [first, second] = seated as [PortIndex, PortIndex];
  const stockLoss = (port: PortIndex, frameIndex: number): StockLossPlay => {
    const died = deathStart(replay, port, frameIndex);
    const state = replay.frames[died]!.ports[port]!.state!;
    const finisher = attacks?.find(
      (a) => a.opponentPort === port && a.deathFrameIndex === died,
    );
    return {
      kind: PlayEventKind.StockLoss,
      startFrameIndex: frameIndex,
      endFrameIndex: frameIndex,
      port,
      opponentPort: port === first ? second : first,
      damagePercent: state.damagePercent,
      deathDirection:
        getDeathDirection(state.actionStateId, state.positionX) ?? undefined,
      finisher: finisher && {
        move: finisher.move,
        startFrameIndex: finisher.startFrameIndex,
        finish: finisher.finish!,
      },
    };
  };
  const lastFrameIndex = replay.frames.length - 1;
  const lastStocks = [first, second].filter((port) =>
    lastStockLossUnrecorded(replay, port),
  );
  return [
    ...findStockLossFrames(replay, first, second).map((marker) =>
      stockLoss(
        marker.side === "perspective" ? first : second,
        marker.frameIndex,
      ),
    ),
    ...lastStocks.map((port) => stockLoss(port, lastFrameIndex)),
  ];
}

function comboGapPlays(replay: Replay): ComboGapPlay[] {
  const combo = computeComboEscapeGaps(replay);
  const roll = computeRollEscapeGaps(replay, undefined, combo);
  const play =
    (source: ComboGapPlay["source"]) =>
    (gap: ComboEscapeGap): ComboGapPlay => ({
      kind: PlayEventKind.ComboGap,
      startFrameIndex: gap.gapStartFrameIndex,
      endFrameIndex: gap.gapEndFrameIndex,
      attackerPort: gap.attackerPort,
      victimPort: gap.victimPort,
      source,
      actionableFrameIndices: gap.actionableFrameIndices,
      actionableFrameCount: gap.actionableFrameCount,
      anchorWorldX: gap.anchorWorldX,
      anchorWorldY: gap.anchorWorldY,
      anchorFacingRight: gap.anchorFacingRight,
    });
  return [
    ...combo.map(play(ComboGapSource.Combo)),
    ...roll.map(play(ComboGapSource.Roll)),
  ];
}

function aerialLandingPlays(replay: Replay): AerialLandingPlay[] {
  return computeAerialLandings(replay).map(
    ({ frameIndex, endFrameIndex, ...landing }) => ({
      kind: PlayEventKind.AerialLanding,
      startFrameIndex: frameIndex,
      endFrameIndex,
      ...landing,
    }),
  );
}

function hitDIPlays(replay: Replay, ports: readonly PortIndex[]): HitDIPlay[] {
  return extractAllHitsWithDI(replay)
    .filter((hit) => ports.includes(hit.victimPort) && !hit.inputUnavailable)
    .map((hit) => ({
      kind: PlayEventKind.HitDI,
      startFrameIndex: hit.hitFrameIndex,
      endFrameIndex: hit.endHitlagFrameIndex,
      attackerPort: hit.attackerPort!,
      victimPort: hit.victimPort,
      damageDealt: hit.damageDealt,
      startDamage: hit.startDamage,
      endDamage: hit.endDamage,
      hitlagFrames: hit.diWindowFrames,
      isElectric: hit.isElectric,
      inputCount: hit.inputCount,
      activationFrameIndices: hit.inputs
        .filter((input) => input.isActivation)
        .map((input) => input.frameIndex),
      displacementX: hit.displacement.dx,
      displacementY: hit.displacement.dy,
      direction: hit.cardinal,
      directionFromAttacker: hit.relative,
    }));
}

function matchStats(replay: Replay): Partial<Record<PortIndex, PortStats>> {
  const onStage = supportsNeutralAnalysis(replay.matchSettings?.stageId);
  const stats: Partial<Record<PortIndex, PortStats>> = {};
  for (const port of getSeatedPorts(replay) as PortIndex[]) {
    const counters: PortStats = computeRawCountersForPort(replay, port);
    if (!onStage) for (const key of STAGE_COUNTERS) delete counters[key];
    stats[port] = counters;
  }
  return stats;
}

function desyncResult(replay: Replay): DesyncResult | undefined {
  const assessment = assessDesync(replay);
  if (!assessment.applicable) return undefined;
  const { verdict, regionStart, firstFire, signals, frameCount } = assessment;
  return { verdict, regionStart, firstFire, signals, frameCount };
}

/**
 * Everything the library can say about one match, or the parts of it asked for, as plain JSON
 * data. A part has the same content however many others are asked for.
 */
export function analyzeMatch(
  replay: Replay,
  options: AnalyzeMatchOptions = {},
): MatchAnalysis {
  const all = Object.values(AnalysisPart);
  const asked = options.parts;
  const parts = asked ? all.filter((part) => asked.includes(part)) : all;
  const supported = matchSupport(replay);
  const wants = (part: AnalysisPart, support: PartSupport | FighterSupport) =>
    parts.includes(part) && support.supported;

  const attacks = wants(AnalysisPart.Attacks, supported.attacks)
    ? computeAttacks(replay)
    : undefined;
  const events: PlayEvent[] = [
    ...(wants(AnalysisPart.NeutralHits, supported.neutralHits)
      ? neutralHitPlays(replay)
      : []),
    ...(wants(AnalysisPart.Combos, supported.combos) ? comboPlays(replay) : []),
    ...(wants(AnalysisPart.EdgeGuards, supported.edgeGuards)
      ? edgeGuardPlays(replay)
      : []),
    ...(wants(AnalysisPart.LedgeTraps, supported.ledgeTraps)
      ? ledgeTrapPlays(replay)
      : []),
    ...(wants(AnalysisPart.StockLosses, supported.stockLosses)
      ? stockLossPlays(replay, attacks)
      : []),
    ...(wants(AnalysisPart.ComboGaps, supported.comboGaps)
      ? comboGapPlays(replay)
      : []),
    ...(wants(AnalysisPart.AerialLandings, supported.aerialLandings)
      ? aerialLandingPlays(replay)
      : []),
    ...(parts.includes(AnalysisPart.HitDI) && supported.di.supported
      ? hitDIPlays(replay, supported.di.ports)
      : []),
  ].sort((a, b) => a.startFrameIndex - b.startFrameIndex);
  return plain({
    analysisVersion: ANALYSIS_VERSION,
    parts,
    match: describeMatch(replay),
    supported,
    events,
    attacks,
    timeline: wants(AnalysisPart.Timeline, supported.timeline)
      ? computeAdvantageTimeline(replay)
      : undefined,
    stats: wants(AnalysisPart.Stats, supported.stats)
      ? matchStats(replay)
      : undefined,
    desync: parts.includes(AnalysisPart.Desync)
      ? desyncResult(replay)
      : undefined,
  });
}
