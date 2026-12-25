/** Where a fighter is on the stage and what that means, so an app doesn't have to decide. */
import {
  getSeatedPorts,
  isDeadOrRespawningState,
  isLedgeState,
  type PortIndex,
  type Replay,
  type StateFrame,
} from "@hopskipnfall/rmgr";
import { isOutsideZone } from "./edgeGuard.js";
import { buildRecoveryMap } from "./ledgeTrap.js";
import { perReplay } from "./perReplay.js";
import { supportsNeutralAnalysis } from "./stageGeometry.js";
import {
  distanceToBlastZone,
  distanceToLedge,
  getSurfaces,
  surfaceBelow,
  type BlastZoneDistance,
  type LedgeDistance,
  type StageSurface,
} from "./stageSurfaces.js";

/** How far a grounded fighter's recorded height may sit from the floor's. */
const HEIGHT_ROUNDING = 1;

/** Undefined where edge guards aren't detected. */
const recoveries = perReplay((replay) => {
  if (!supportsNeutralAnalysis(replay.matchSettings?.stageId)) return undefined;
  const seated = getSeatedPorts(replay);
  if (seated.length !== 2) return undefined;
  return { seated, map: buildRecoveryMap(replay) };
});

/**
 * Whether the fighter is somewhere it has to recover from: outside the
 * edge-guard boundaries (isOutsideZone), which is more than past the edge.
 * This is only about position; see isRecovering. False while dead, respawning
 * or on the ledge. undefined on a stage the boundaries aren't defined for.
 */
export function isInRecoveryPosition(
  state: Pick<StateFrame, "positionX" | "positionY" | "actionStateId">,
  stageId: number | undefined,
): boolean | undefined {
  if (!supportsNeutralAnalysis(stageId)) return undefined;
  if (
    isDeadOrRespawningState(state.actionStateId) ||
    isLedgeState(state.actionStateId)
  ) {
    return false;
  }
  return isOutsideZone(state.positionX, state.positionY);
}

/**
 * Whether the edge-guard detector has this player recovering on this frame,
 * from the frame a situation opens to the frame that closes it, both included.
 * A player who jumped out to edge guard is in a recovery position but is not
 * recovering. undefined where edge guards aren't detected (not 1v1, other
 * stages) and for a port or frame not in the match.
 */
export function isRecovering(
  replay: Replay,
  port: PortIndex,
  frameIndex: number,
): boolean | undefined {
  const found = recoveries(replay);
  if (!found?.seated.includes(port) || !replay.frames[frameIndex]) {
    return undefined;
  }
  return found.map[frameIndex] === port;
}

/** A field is absent where it doesn't apply to the stage or match. */
export interface StagePosition {
  /** Dead or respawning. The position fields below are then left out. */
  readonly outOfPlay: boolean;
  readonly onLedge: boolean;
  readonly grounded: boolean;
  /** See isInRecoveryPosition. */
  readonly inRecoveryPosition?: boolean;
  /** See isRecovering. */
  readonly recovering?: boolean;
  /**
   * What the fighter is standing on. null when airborne, or when standing on
   * something that isn't in the stage data, such as a moving platform.
   */
  readonly surface?: StageSurface["kind"] | null;
  readonly nearestLedge?: LedgeDistance;
  readonly blastZone?: BlastZoneDistance;
}

/** undefined for a frame the port has no state on. */
export function getStagePosition(
  replay: Replay,
  port: PortIndex,
  frameIndex: number,
): StagePosition | undefined {
  const state = replay.frames[frameIndex]?.ports[port]?.state;
  if (!state) return undefined;
  const stageId = replay.matchSettings?.stageId;
  const { positionX: x, positionY: y, grounded } = state;
  const outOfPlay = isDeadOrRespawningState(state.actionStateId);
  const inRecoveryPosition = isInRecoveryPosition(state, stageId);
  const recovering = isRecovering(replay, port, frameIndex);
  const result = {
    outOfPlay,
    onLedge: isLedgeState(state.actionStateId),
    grounded,
    ...(inRecoveryPosition === undefined ? {} : { inRecoveryPosition }),
    ...(recovering === undefined ? {} : { recovering }),
  };
  if (outOfPlay) return result;

  let surface: StageSurface["kind"] | null | undefined;
  if (getSurfaces(stageId)) {
    const below = grounded
      ? surfaceBelow(stageId, x, y + HEIGHT_ROUNDING)
      : null;
    surface =
      below && y - below.y <= HEIGHT_ROUNDING ? below.surface.kind : null;
  }
  const nearestLedge = distanceToLedge(stageId, x, y);
  const blastZone = distanceToBlastZone(stageId, x, y);
  return {
    ...result,
    ...(surface === undefined ? {} : { surface }),
    ...(nearestLedge ? { nearestLedge } : {}),
    ...(blastZone ? { blastZone } : {}),
  };
}
