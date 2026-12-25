import { describe, it, expect } from "vitest";
import { STAGE_IDS, stageData } from "./stageData.js";
import {
  hasDreamLandGround,
  stageBlastZone,
  stageGeometry,
  stageLedges,
} from "./stageGeometry.js";
import {
  distanceToBlastZone,
  distanceToLedge,
  getLedges,
  getSurfaces,
  surfaceBelow,
} from "./stageSurfaces.js";

const DREAM_LAND = 0x06;
const byX = <T>(items: readonly T[], x: (item: T) => number): T[] =>
  [...items].sort((a, b) => x(a) - x(b));

describe("Dream Land layouts", () => {
  const ids = STAGE_IDS.filter(hasDreamLandGround);

  it("covers the copies and the omega stages", () => {
    expect(ids.length).toBeGreaterThan(20);
  });

  it.each(ids)("agrees with stageGeometry on stage %i", (id) => {
    const surfaces = getSurfaces(id)!.map(({ kind, points }) => ({
      kind,
      leftX: points[0]!.x,
      rightX: points[points.length - 1]!.x,
      y: points[0]!.y,
    }));
    expect(byX(surfaces, (s) => s.leftX)).toEqual(
      byX(stageGeometry(id)!, (s) => s.leftX),
    );
    for (const { kind, points } of getSurfaces(id)!) {
      expect(kind).toBeDefined();
      expect(new Set(points.map((p) => p.y)).size).toBe(1);
    }
    expect(byX(getLedges(id)!, (l) => l.x)).toEqual(stageLedges(id));
    const zone = stageBlastZone(id)!;
    expect(distanceToBlastZone(id, 0, 0)).toMatchObject({
      left: -zone.leftX,
      right: zone.rightX,
      top: zone.topY,
      bottom: -zone.bottomY,
    });
  });
});

describe("ledges", () => {
  it("has none on pass-through platforms without the cliff flag", () => {
    expect(getLedges(DREAM_LAND)!.map((l) => l.y)).toEqual([0, 0]);
  });

  it("skips the left end of a floor made of the one material", () => {
    // Saffron City's line from x=960 to x=1980 at y=810.
    const ledges = getLedges(0x07)!.filter((l) => l.y === 810);
    expect(ledges).toEqual([{ x: 1980, y: 810, side: "right" }]);
  });

  it("finds them on platforms that carry both flags", () => {
    expect(getLedges(0x09)!).toContainEqual({ x: 531, y: 780, side: "left" });
  });

  it("is empty, not undefined, on a stage without any", () => {
    expect(getLedges(0x00)).toEqual([]);
    expect(distanceToLedge(0x00, 0, 0)).toBeNull();
  });

  it("puts every ledge at the end of a surface", () => {
    for (const id of STAGE_IDS) {
      const ends = (getSurfaces(id) ?? []).flatMap(({ points }) => [
        points[0]!,
        points[points.length - 1]!,
      ]);
      for (const { x, y } of getLedges(id) ?? []) {
        expect(ends).toContainEqual({ x, y });
      }
    }
  });
});

describe("surfaceBelow", () => {
  it("takes the highest surface at or under the point", () => {
    expect(surfaceBelow(DREAM_LAND, 0, 2000)!.y).toBe(1542);
    expect(surfaceBelow(DREAM_LAND, 0, 1542)!.y).toBe(1542);
    expect(surfaceBelow(DREAM_LAND, 0, 1541)).toMatchObject({
      y: 0,
      surface: { kind: "ground" },
    });
  });

  it("is null off the side and underneath", () => {
    expect(surfaceBelow(DREAM_LAND, 2400, 100)).toBeNull();
    expect(surfaceBelow(DREAM_LAND, 0, -1)).toBeNull();
  });

  it("allows for float rounding at an edge", () => {
    expect(surfaceBelow(DREAM_LAND, 2318.000244140625, 0)!.y).toBe(0);
    expect(surfaceBelow(DREAM_LAND, 2319, 0)).toBeNull();
  });

  it("follows a slope", () => {
    // Peach's Castle, from (-1980, 1571) to (-1333, 1401).
    const y = surfaceBelow(0x00, (-1980 - 1333) / 2, 1500)!.y;
    expect(y).toBeCloseTo((1571 + 1401) / 2);
  });
});

describe("distances", () => {
  it("names the nearest ledge", () => {
    expect(distanceToLedge(DREAM_LAND, -2618, 400)).toEqual({
      ledge: { x: -2318, y: 0, side: "left" },
      distance: 500,
    });
  });

  it("names the nearest blast zone and goes negative past it", () => {
    expect(distanceToBlastZone(DREAM_LAND, 8800, 0)).toMatchObject({
      nearest: "right",
      distance: 200,
    });
    expect(distanceToBlastZone(DREAM_LAND, 0, -3600)).toMatchObject({
      nearest: "bottom",
      distance: -100,
    });
  });
});

describe("no data", () => {
  it.each([undefined, 9999])("is undefined for stage %s", (id) => {
    expect(getSurfaces(id)).toBeUndefined();
    expect(getLedges(id)).toBeUndefined();
    expect(surfaceBelow(id, 0, 0)).toBeUndefined();
    expect(distanceToLedge(id, 0, 0)).toBeUndefined();
    expect(distanceToBlastZone(id, 0, 0)).toBeUndefined();
  });

  it("does not guess floors where they all move", () => {
    // World 1-1
    expect(stageData(0x61)).toBeDefined();
    expect(getSurfaces(0x61)).toBeUndefined();
    expect(surfaceBelow(0x61, 0, 0)).toBeUndefined();
    expect(distanceToBlastZone(0x61, 0, 0)).toBeDefined();
  });

  it("has no ledge past a blast zone", () => {
    for (const id of STAGE_IDS) {
      for (const { x, y } of getLedges(id) ?? []) {
        expect(distanceToBlastZone(id, x, y)!.distance).toBeGreaterThan(0);
      }
    }
    expect(getLedges(0x08)!.some(({ x }) => x === -7935)).toBe(false);
  });
});
