import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  ITKind,
  ItemLinkId,
  parseReplay,
  type Frame,
  type Replay,
} from "@hopskipnfall/rmgr";
import { extractBombExplosions } from "./bombEvents.js";
import { readReplay } from "./correctReplay.js";
import { shouldDrawSyntheticHeldItem } from "./heldItems.js";
import { assignItemHolders } from "./itemHolders.js";
import { analyzeMatch } from "./playByPlay.js";

const LINK = 0x05;
const YOUNG_LINK = 0x1f;
const FOX = 0x01;
const PULL = 0xeb;
const AIR_PULL = 0xec;
const GET = 0x64;
const WAIT = 0x0a;

const IN_HAND = { positionX: -69.791, positionY: 341.639, positionZ: 113.819 };

function bomb(over: Record<string, unknown> = {}) {
  return {
    frame: 0,
    objectAddress: 0x8000,
    linkId: ItemLinkId.Item,
    kind: ITKind.Bomb,
    ...IN_HAND,
    ...over,
  };
}

const free = (x: number, y: number, over: Record<string, unknown> = {}) =>
  bomb({ positionX: x, positionY: y, positionZ: 0, ...over });

/** A fighter: character, action state, x, frames into the state. */
type Fighter = readonly [number, number, number?, number?];

function frame(fighters: readonly Fighter[], items: unknown[]): Frame {
  const ports = fighters.map(
    ([characterId, actionStateId, x = 0, afc = 0]) => ({
      state: {
        characterId,
        actionStateId,
        positionX: x,
        positionY: 0,
        facingDirection: 1,
        actionFrameCounter: afc,
      },
    }),
  );
  return { frame: 0, ports: { ...ports }, items } as never;
}

const replayOf = (frames: Frame[], over: Record<string, unknown> = {}) =>
  ({ frames, matchSettings: { stageId: 0 }, ...over }) as unknown as Replay;

const holders = (replay: Replay) =>
  assignItemHolders(replay).frames.map((f) =>
    (f.items ?? []).map((item) => item.holderPort ?? null),
  );

describe("assignItemHolders", () => {
  it("gives a pulled bomb to the Link pulling it, and leaves it with them", () => {
    const replay = replayOf([
      frame(
        [
          [FOX, WAIT],
          [LINK, PULL],
        ],
        [bomb()],
      ),
      frame(
        [
          [FOX, WAIT],
          [LINK, WAIT],
        ],
        [bomb()],
      ),
    ]);
    expect(holders(replay)).toEqual([[1], [1]]);
  });

  it("counts every Link, pulling on the ground or in the air", () => {
    for (const character of [LINK, 0x13, 0x27, 0x23, YOUNG_LINK, 0x5b]) {
      const replay = replayOf([frame([[character, AIR_PULL]], [bomb()])]);
      expect(holders(replay)).toEqual([[0]]);
    }
  });

  it("lets go of a thrown bomb and follows it to whoever catches it", () => {
    const replay = replayOf([
      frame(
        [
          [LINK, PULL],
          [FOX, WAIT],
        ],
        [bomb()],
      ),
      frame(
        [
          [LINK, WAIT],
          [FOX, WAIT],
        ],
        [free(500, 100)],
      ),
      frame(
        [
          [LINK, WAIT, 0],
          [FOX, GET, 600],
        ],
        [bomb()],
      ),
    ]);
    expect(holders(replay)).toEqual([[0], [null], [1]]);
  });

  it("picks the nearest of two fighters picking something up", () => {
    const replay = replayOf([
      frame(
        [
          [FOX, WAIT],
          [FOX, WAIT],
        ],
        [free(500, 0)],
      ),
      frame(
        [
          [FOX, GET, 100],
          [FOX, GET, 450],
        ],
        [bomb()],
      ),
    ]);
    expect(holders(replay)).toEqual([[null], [1]]);
  });

  it("takes a new bomb at a reused address for a new pull", () => {
    const replay = replayOf([
      frame(
        [
          [LINK, PULL],
          [LINK, WAIT],
        ],
        [bomb()],
      ),
      frame(
        [
          [LINK, WAIT],
          [LINK, WAIT],
        ],
        [free(500, 100)],
      ),
      frame(
        [
          [LINK, WAIT],
          [LINK, PULL],
        ],
        [bomb()],
      ),
    ]);
    expect(holders(replay)).toEqual([[0], [null], [1]]);
  });

  it("settles held bombs before new ones, wherever they are in the list", () => {
    const fighters: Fighter[] = [
      [LINK, PULL, 0, 30],
      [LINK, PULL, 0, 10],
    ];
    const replay = replayOf([
      frame(
        [
          [LINK, PULL],
          [LINK, WAIT],
        ],
        [bomb()],
      ),
      frame(fighters, [bomb({ objectAddress: 0x9000 }), bomb()]),
    ]);
    expect(holders(replay)).toEqual([[0], [1, 0]]);
  });

  it("chooses the Link furthest into the pull", () => {
    const replay = replayOf([
      frame(
        [
          [LINK, PULL, 0, 3],
          [LINK, AIR_PULL, 0, 8],
        ],
        [bomb()],
      ),
    ]);
    expect(holders(replay)).toEqual([[1]]);
  });

  it("leaves a bomb nobody could be holding as recorded", () => {
    const replay = replayOf([
      frame(
        [
          [LINK, WAIT],
          [FOX, PULL],
        ],
        [bomb()],
      ),
    ]);
    expect(assignItemHolders(replay)).toBe(replay);
  });

  it("leaves other items and free bombs alone", () => {
    const pulling: Fighter[] = [[LINK, PULL]];
    for (const item of [
      free(10, 20),
      bomb({ positionZ: 0 }),
      bomb({ kind: ITKind.BobOmb }),
      bomb({ linkId: ItemLinkId.Weapon }),
    ]) {
      const replay = replayOf([frame(pulling, [item])]);
      expect(assignItemHolders(replay)).toBe(replay);
    }
  });

  it("never touches a file that records holders, whatever its items look like", () => {
    const lookalikes = [bomb({ holderPort: 0xff }), bomb()];
    for (const recent of [
      { hasItemHolderData: true },
      { hasItemHolderData: true, header: { familyVersion: 7, goodName: "" } },
      { header: { familyVersion: 8, goodName: "" } },
    ]) {
      for (const item of lookalikes) {
        const replay = replayOf([frame([[LINK, PULL]], [item])], recent);
        const frames = structuredClone(replay.frames);
        expect(assignItemHolders(replay)).toBe(replay);
        expect(replay.frames).toEqual(frames);
      }
      const noItems = replayOf([frame([[LINK, PULL]], [])], recent);
      expect(assignItemHolders(noItems)).toBe(noItems);
    }
  });

  it("returns a new replay, sharing what did not change", () => {
    const item = bomb();
    const replay = replayOf([
      frame([[LINK, WAIT]], []),
      frame([[LINK, PULL]], [item]),
    ]);
    const result = assignItemHolders(replay);
    expect(result).not.toBe(replay);
    expect(result.frames[0]).toBe(replay.frames[0]);
    expect(result.frames[1]!.ports).toBe(replay.frames[1]!.ports);
    expect(item).not.toHaveProperty("holderPort");
    expect(replay.frames[1]!.items![0]).toBe(item);
    expect(result.hasItemHolderData).toBeUndefined();
    expect(assignItemHolders(replay)).toBe(result);
    expect(assignItemHolders(result)).toBe(result);
  });
});

describe("apps and detectors with recovered holders", () => {
  it("does not draw a second bomb", () => {
    const replay = replayOf([frame([[LINK, PULL]], [bomb()])]);
    expect(shouldDrawSyntheticHeldItem(replay)).toBe(false);
    expect(shouldDrawSyntheticHeldItem(assignItemHolders(replay))).toBe(false);
    const noItems = replayOf([frame([[LINK, PULL]], [])]);
    expect(shouldDrawSyntheticHeldItem(noItems)).toBe(true);
  });

  it("does not explode a bomb that went with its holder", () => {
    const replay = replayOf([
      frame([[LINK, PULL]], [bomb()]),
      frame([[LINK, WAIT]], []),
    ]);
    expect(extractBombExplosions(replay)).toEqual([]);
  });

  it("is the same from parseReplay and readReplay", async () => {
    const dir = new URL("../fixtures/replays/", import.meta.url);
    const bytes = () =>
      readFileSync(new URL("20260813-175723-George-Harold.rmgr", dir));
    const raw = await parseReplay(bytes());
    const read = await readReplay(bytes());
    const held = (replay: Replay) =>
      replay.frames.flatMap((f) =>
        (f.items ?? []).filter((item) => (item.holderPort ?? 0xff) < 4),
      ).length;
    expect(held(raw)).toBe(0);
    expect(held(read)).toBeGreaterThan(0);
    expect(read.hasItemHolderData).toBe(false);
    expect(analyzeMatch(raw)).toStrictEqual(analyzeMatch(read));
    expect(extractBombExplosions(raw)).toEqual(extractBombExplosions(read));
  });
});
