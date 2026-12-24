import {
  getSeatedPorts,
  type PortIndex,
  type Replay,
} from "@hopskipnfall/rmgr";
import { computeNeutralHitEvents } from "./neutralHits.js";
import { supportsNeutralAnalysis } from "./stageGeometry.js";
import { buildRecoveryMap, buildLedgeMap } from "./ledgeTrap.js";

/**
 * A single frame's match-state relative to `perspectivePort`:
 * - "advantage": perspective just landed a neutral-hit opening it's still
 *   winning, is edge-guarding the opponent, or is ledge-trapping them.
 * - "disadvantage": the mirror image — perspective is on the losing side
 *   of one of those same three situations.
 * - "neutral": neither player is in any of the above - including a
 *   dead/respawning state with no active advantage/disadvantage situation
 *   (e.g. riding the spawn platform), since that's brief enough not to
 *   warrant its own color.
 * - "other": frame data missing for one of the two ports.
 * - "unanalyzed": a stage without neutral analysis; a plain track.
 */
export const FrameClassification = {
  Neutral: "neutral",
  Advantage: "advantage",
  Disadvantage: "disadvantage",
  Other: "other",
  Unanalyzed: "unanalyzed",
} as const;
export type FrameClassification =
  (typeof FrameClassification)[keyof typeof FrameClassification];

/**
 * Classifies every frame of `replay` from `perspectivePort`'s point of
 * view. Returns one classification per `replay.frames` index. Empty for
 * any replay that isn't exactly 1v1.
 */
export function classifyMatchFrames(
  replay: Replay,
  perspectivePort: PortIndex,
  opponentPort: PortIndex,
): FrameClassification[] {
  if (getSeatedPorts(replay).length !== 2) {
    return [];
  }
  if (!supportsNeutralAnalysis(replay.matchSettings?.stageId)) {
    return new Array<FrameClassification>(replay.frames.length).fill(
      FrameClassification.Unanalyzed,
    );
  }

  const exchangeAttacker = new Map<number, PortIndex>();
  for (const ev of computeNeutralHitEvents(replay)) {
    const start = ev.frameIndex;
    const end = ev.endFrameIndex ?? ev.frameIndex;
    for (let i = start; i <= end; i++) {
      exchangeAttacker.set(i, ev.attackerPort);
    }
  }

  const recoveryMap = buildRecoveryMap(replay);
  const ledgeMap = buildLedgeMap(replay);

  const result: FrameClassification[] = new Array(replay.frames.length);

  for (let i = 0; i < replay.frames.length; i++) {
    const attacker = exchangeAttacker.get(i);
    if (attacker !== undefined) {
      result[i] =
        attacker === perspectivePort
          ? FrameClassification.Advantage
          : FrameClassification.Disadvantage;
      continue;
    }

    const recoveringPort = recoveryMap[i];
    if (recoveringPort !== null && recoveringPort !== undefined) {
      result[i] =
        recoveringPort === perspectivePort
          ? FrameClassification.Disadvantage
          : FrameClassification.Advantage;
      continue;
    }

    const ledgePort = ledgeMap[i];
    if (ledgePort !== null && ledgePort !== undefined) {
      result[i] =
        ledgePort === perspectivePort
          ? FrameClassification.Disadvantage
          : FrameClassification.Advantage;
      continue;
    }

    const frame = replay.frames[i];
    const pState = frame?.ports[perspectivePort]?.state;
    const oState = frame?.ports[opponentPort]?.state;
    result[i] =
      pState && oState
        ? FrameClassification.Neutral
        : FrameClassification.Other;
  }

  return result;
}

/** A stretch of the match in which who had the advantage did not change. */
export interface AdvantageSpan {
  /** Indices into `replay.frames`, both inclusive. */
  readonly startFrameIndex: number;
  readonly endFrameIndex: number;
  /** Who had the advantage, or null in neutral. */
  readonly advantagePort: PortIndex | null;
}

/**
 * The whole match as back-to-back stretches of neutral and of one player's advantage: an opening
 * and what followed it, an edge guard, or a ledge trap. Where those overlap, the opening decides,
 * then the edge guard. Frames without data for both players are left out. Empty unless the match
 * is 1v1 on a stage with neutral analysis.
 */
export function computeAdvantageTimeline(replay: Replay): AdvantageSpan[] {
  const [first, second] = getSeatedPorts(replay) as PortIndex[];
  if (first === undefined || second === undefined) return [];
  const spans: {
    startFrameIndex: number;
    endFrameIndex: number;
    advantagePort: PortIndex | null;
  }[] = [];
  classifyMatchFrames(replay, first, second).forEach((state, i) => {
    if (
      state === FrameClassification.Other ||
      state === FrameClassification.Unanalyzed
    )
      return;
    const advantagePort =
      state === FrameClassification.Advantage
        ? first
        : state === FrameClassification.Disadvantage
          ? second
          : null;
    const span = spans[spans.length - 1];
    if (
      span &&
      span.advantagePort === advantagePort &&
      span.endFrameIndex === i - 1
    ) {
      span.endFrameIndex = i;
    } else {
      spans.push({ startFrameIndex: i, endFrameIndex: i, advantagePort });
    }
  });
  return spans;
}

/** A frame at which one side lost a stock, for the timeline's vertical stock-loss markers. */
export interface StockLossMarker {
  readonly frameIndex: number;
  readonly side: "perspective" | "opponent";
}

/**
 * Finds every frame at which `perspectivePort` or `opponentPort`'s
 * `stocksRemaining` decreased from the previous frame it had data for.
 * Empty for any replay that isn't exactly 1v1.
 */
export function findStockLossFrames(
  replay: Replay,
  perspectivePort: PortIndex,
  opponentPort: PortIndex,
): StockLossMarker[] {
  if (getSeatedPorts(replay).length !== 2) {
    return [];
  }

  const markers: StockLossMarker[] = [];
  let prevPerspectiveStocks: number | undefined;
  let prevOpponentStocks: number | undefined;

  for (let i = 0; i < replay.frames.length; i++) {
    const frame = replay.frames[i];
    const pStocks = frame?.ports[perspectivePort]?.state?.stocksRemaining;
    const oStocks = frame?.ports[opponentPort]?.state?.stocksRemaining;

    if (pStocks !== undefined) {
      if (
        prevPerspectiveStocks !== undefined &&
        pStocks < prevPerspectiveStocks
      ) {
        markers.push({ frameIndex: i, side: "perspective" });
      }
      prevPerspectiveStocks = pStocks;
    }

    if (oStocks !== undefined) {
      if (prevOpponentStocks !== undefined && oStocks < prevOpponentStocks) {
        markers.push({ frameIndex: i, side: "opponent" });
      }
      prevOpponentStocks = oStocks;
    }
  }

  return markers;
}
