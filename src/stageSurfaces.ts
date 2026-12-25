/**
 * Floors, ledges and distances for any stage with collision data (stageData.ts).
 * That is fixed collision only: moving platforms are not in the data, so they
 * are never a surface or a ledge here.
 *
 * Every function returns undefined for a stage without data. That includes,
 * for all but the blast zone, a stage whose floors all move.
 */
import { stageData, type StageData, type StageLine } from "./stageData.js";
import {
  stageBlastZone,
  type LedgePoint,
  type StageVertex,
} from "./stageGeometry.js";

/** Vertex flags and material (mp/mpdef.h). A segment takes its first vertex's. */
const PASS_FLAG = 0x4000;
const CLIFF_FLAG = 0x8000;
const MATERIAL_MASK = 0x00ff;
/** This material can't be grabbed at a floor's left end. */
const NO_LEFT_GRAB_MATERIAL = 4;
/** Float32 rounding in recorded positions: a fighter at an edge reads just past it. */
const X_ROUNDING = 0.001;
/** How far in from a floor's end the game still catches its ledge. */
const CLIFF_CATCH_DEPTH = 800;

export interface StageSurface {
  /** "platform" can be dropped through, "ground" can't. */
  readonly kind: "ground" | "platform";
  /** Left to right. */
  readonly points: readonly StageVertex[];
}

export interface SurfacePoint {
  readonly surface: StageSurface;
  /** The surface's height at the queried x. */
  readonly y: number;
}

export interface LedgeDistance {
  readonly ledge: LedgePoint;
  readonly distance: number;
}

export type BlastZoneSide = "left" | "right" | "top" | "bottom";

export interface BlastZoneDistance {
  /** How far inside each boundary the point is; negative once past it. */
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
  readonly nearest: BlastZoneSide;
  /** The distance to `nearest`. */
  readonly distance: number;
}

interface Floors {
  readonly surfaces: readonly StageSurface[];
  readonly ledges: readonly LedgePoint[];
}

/** A floor line split wherever it changes between solid and pass-through. */
function floorSurfaces({ points }: StageLine): StageSurface[] {
  const surfaces: { kind: StageSurface["kind"]; points: StageVertex[] }[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const [x, y, flags] = points[i]!;
    const [nextX, nextY] = points[i + 1]!;
    const kind = flags & PASS_FLAG ? "platform" : "ground";
    let surface = surfaces[surfaces.length - 1];
    if (surface?.kind !== kind) {
      surface = { kind, points: [{ x, y }] };
      surfaces.push(surface);
    }
    surface.points.push({ x: nextX, y: nextY });
  }
  for (const { points } of surfaces) {
    if (points[0]!.x > points[points.length - 1]!.x) points.reverse();
  }
  return surfaces;
}

/**
 * The ledges at the two ends of a floor line, as the game's cliff catch finds
 * them (mpProcessCheckTest{L,R}CliffCollision): a fighter facing right catches
 * the left end and one facing left the right end, where the floor segment
 * they cross near that end is flagged as a cliff.
 */
function lineLedges({ points }: StageLine): LedgePoint[] {
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const [left, right] = first[0] < last[0] ? [first, last] : [last, first];
  const grabbable = (side: LedgePoint["side"]) =>
    points.slice(0, -1).some(([x, , flags], i) => {
      if (!(flags & CLIFF_FLAG)) return false;
      const nextX = points[i + 1]![0];
      return side === "left"
        ? (flags & MATERIAL_MASK) !== NO_LEFT_GRAB_MATERIAL &&
            Math.min(x, nextX) - left[0] < CLIFF_CATCH_DEPTH
        : right[0] - Math.max(x, nextX) < CLIFF_CATCH_DEPTH;
    });
  const ledges: LedgePoint[] = [];
  if (grabbable("left")) {
    ledges.push({ x: left[0], y: left[1], side: "left" });
  }
  if (grabbable("right")) {
    ledges.push({ x: right[0], y: right[1], side: "right" });
  }
  return ledges;
}

const cache = new WeakMap<StageData, Floors>();

function floors(stageId: number | undefined): Floors | undefined {
  const data = stageData(stageId);
  if (!data) return undefined;
  let result = cache.get(data);
  if (!result) {
    const lines = data.lines.filter((line) => line.kind === "floor");
    if (!lines.length) return undefined;
    const [top, bottom, right, left] = data.blastZone;
    result = {
      surfaces: lines.flatMap(floorSurfaces),
      // Some floors run on past the blast zone, where nobody lives to grab them.
      ledges: lines
        .flatMap(lineLedges)
        .filter(({ x, y }) => x > left && x < right && y > bottom && y < top),
    };
    cache.set(data, result);
  }
  return result;
}

/** Everything fighters can stand on. Callers must not modify it. */
export function getSurfaces(
  stageId: number | undefined,
): readonly StageSurface[] | undefined {
  return floors(stageId)?.surfaces;
}

/** The ledges that can be grabbed. Callers must not modify them. */
export function getLedges(
  stageId: number | undefined,
): readonly LedgePoint[] | undefined {
  return floors(stageId)?.ledges;
}

function heightAt(
  { points }: StageSurface,
  x: number,
  maxY: number,
): number | undefined {
  let height: number | undefined;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const left = Math.min(a.x, b.x) - X_ROUNDING;
    const right = Math.max(a.x, b.x) + X_ROUNDING;
    if (x < left || x > right) continue;
    const y =
      a.x === b.x
        ? Math.max(a.y, b.y)
        : a.y + ((b.y - a.y) * (x - a.x)) / (b.x - a.x);
    if (y <= maxY && (height === undefined || y > height)) height = y;
  }
  return height;
}

/** The highest surface at or under a point, or null if there is none. */
export function surfaceBelow(
  stageId: number | undefined,
  x: number,
  y: number,
): SurfacePoint | null | undefined {
  const surfaces = getSurfaces(stageId);
  if (!surfaces) return undefined;
  let below: SurfacePoint | null = null;
  for (const surface of surfaces) {
    const height = heightAt(surface, x, y);
    if (height !== undefined && (!below || height > below.y)) {
      below = { surface, y: height };
    }
  }
  return below;
}

/** The nearest ledge in a straight line, or null on a stage with no ledges. */
export function distanceToLedge(
  stageId: number | undefined,
  x: number,
  y: number,
): LedgeDistance | null | undefined {
  const ledges = getLedges(stageId);
  if (!ledges) return undefined;
  let nearest: LedgeDistance | null = null;
  for (const ledge of ledges) {
    const distance = Math.hypot(x - ledge.x, y - ledge.y);
    if (!nearest || distance < nearest.distance) {
      nearest = { ledge, distance };
    }
  }
  return nearest;
}

export function distanceToBlastZone(
  stageId: number | undefined,
  x: number,
  y: number,
): BlastZoneDistance | undefined {
  const zone = stageBlastZone(stageId);
  if (!zone) return undefined;
  const sides = {
    left: x - zone.leftX,
    right: zone.rightX - x,
    top: zone.topY - y,
    bottom: y - zone.bottomY,
  };
  const nearest = (Object.keys(sides) as BlastZoneSide[]).reduce((a, b) =>
    sides[b] < sides[a] ? b : a,
  );
  return { ...sides, nearest, distance: sides[nearest] };
}
