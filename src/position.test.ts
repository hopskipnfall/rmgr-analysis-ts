import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  ActionStateId,
  GoodName,
  getSeatedPorts,
  parseReplay,
  type Frame,
  type PortIndex,
  type Replay,
} from "@hopskipnfall/rmgr";
import { describe, it, expect } from "vitest";
import { computeEdgeGuardEvents, EdgeGuardEventKind } from "./edgeGuard.js";
import {
  getStagePosition,
  isInRecoveryPosition,
  isRecovering,
} from "./position.js";

const DREAM_LAND = 0x06;

const at = (
  positionX: number,
  positionY: number,
  actionStateId: number = ActionStateId.Idle,
) => ({ positionX, positionY, actionStateId });

interface PortState {
  x: number;
  y: number;
  state?: number;
  grounded?: boolean;
  hitstun?: number;
}

function makeReplay(
  frames: [PortState, PortState][],
  stageId = DREAM_LAND,
): Replay {
  return {
    header: { goodName: GoodName.SuperSmashBros_U },
    matchStart: {
      playerNames: ["a", "b", "", ""],
      slotType: ["human", "human", "empty", "empty"],
    },
    matchSettings: { stageId },
    frames: frames.map((pair, frame): Frame => {
      const ports: Record<number, unknown> = {};
      pair.forEach((p, port) => {
        ports[port] = {
          state: {
            frame,
            port,
            actionStateId: p.state ?? ActionStateId.Idle,
            positionX: p.x,
            positionY: p.y,
            grounded: p.grounded ?? false,
            hitstunCounter: p.hitstun ?? 0,
            jumpsRemaining: 1,
            stocksRemaining: 3,
            damagePercent: 0,
          },
        };
      });
      return { frame, ports } as unknown as Frame;
    }),
  } as unknown as Replay;
}

describe("isInRecoveryPosition", () => {
  it.each([1, -1])("splits at the boundary, side %i", (side) => {
    // The boundary is x = 2916 at y = 58, leaning out to 3570 at y = 4158.
    expect(isInRecoveryPosition(at(side * 2916, 58), DREAM_LAND)).toBe(false);
    expect(isInRecoveryPosition(at(side * 2917, 58), DREAM_LAND)).toBe(true);
    expect(isInRecoveryPosition(at(side * 3569, 4158), DREAM_LAND)).toBe(false);
    expect(isInRecoveryPosition(at(side * 3571, 4158), DREAM_LAND)).toBe(true);
    // Past the edge is not enough.
    expect(isInRecoveryPosition(at(side * 2500, 0), DREAM_LAND)).toBe(false);
    expect(isInRecoveryPosition(at(side * 2500, -1399), DREAM_LAND)).toBe(
      false,
    );
    expect(isInRecoveryPosition(at(side * 2500, -1401), DREAM_LAND)).toBe(true);
  });

  it("covers underneath the stage", () => {
    expect(isInRecoveryPosition(at(0, -1071), DREAM_LAND)).toBe(false);
    expect(isInRecoveryPosition(at(0, -1073), DREAM_LAND)).toBe(true);
  });

  it.each([
    ActionStateId.CliffCatch,
    ActionStateId.CliffWait,
    ActionStateId.DeadD,
    ActionStateId.ReviveWait,
  ])("is false in state %i", (state) => {
    expect(isInRecoveryPosition(at(5000, -2000, state), DREAM_LAND)).toBe(
      false,
    );
  });

  it("is undefined on other stages", () => {
    expect(isInRecoveryPosition(at(5000, 0), 0x00)).toBeUndefined();
    expect(isInRecoveryPosition(at(5000, 0), undefined)).toBeUndefined();
  });
});

describe("isRecovering", () => {
  const ground = { x: 0, y: 0, grounded: true };
  const hit = { x: 3500, y: 300, state: 0x30, hitstun: 20 };
  const out = { x: 3600, y: 300 };
  // Port 1 is knocked out; port 0 then jumps out after it.
  const replay = makeReplay([
    [ground, ground],
    [ground, hit],
    [ground, out],
    [{ x: -3400, y: 500 }, out],
    [{ x: -3400, y: 500 }, out],
  ]);

  it("does not count an edge guarder who jumped out", () => {
    const position = getStagePosition(replay, 0, 3)!;
    expect(position.inRecoveryPosition).toBe(true);
    expect(position.recovering).toBe(false);
    expect(isRecovering(replay, 1, 3)).toBe(true);
    expect(isRecovering(replay, 1, 0)).toBe(false);
  });

  it("is undefined where edge guards aren't detected", () => {
    const frames: [PortState, PortState][] = [[ground, ground]];
    expect(isRecovering(makeReplay(frames, 0x00), 0, 0)).toBeUndefined();
    const alone = makeReplay(frames);
    delete (alone.frames[0]!.ports as Record<number, unknown>)[1];
    expect(isRecovering(alone, 0, 0)).toBeUndefined();
    expect(isRecovering(replay, 2, 0)).toBeUndefined();
    expect(isRecovering(replay, 0, 99)).toBeUndefined();
  });
});

describe("getStagePosition", () => {
  const one = (p: PortState, stageId?: number) =>
    getStagePosition(makeReplay([[p, p]], stageId), 0, 0)!;

  it("says what the fighter is standing on", () => {
    expect(one({ x: 0, y: 0, grounded: true }).surface).toBe("ground");
    expect(one({ x: 0, y: 1542, grounded: true }).surface).toBe("platform");
    expect(one({ x: 0, y: 500 }).surface).toBeNull();
    // The respawn platform is not a stage surface.
    expect(one({ x: 0, y: 2526, grounded: true }).surface).toBeNull();
  });

  it("describes a ledge hang", () => {
    expect(
      one({ x: -2400, y: -900, state: ActionStateId.CliffWait }),
    ).toMatchObject({
      onLedge: true,
      inRecoveryPosition: false,
      surface: null,
      nearestLedge: { ledge: { side: "left" } },
      blastZone: { nearest: "bottom", distance: 2600 },
    });
  });

  it("leaves position fields out while dead or respawning", () => {
    expect(one({ x: 0, y: -4000, state: ActionStateId.DeadD })).toEqual({
      outOfPlay: true,
      onLedge: false,
      grounded: false,
      inRecoveryPosition: false,
      recovering: false,
    });
  });

  it("leaves the recovery fields out on other stages", () => {
    const position = one({ x: 0, y: 500 }, 0x00);
    expect(position).not.toHaveProperty("inRecoveryPosition");
    expect(position).not.toHaveProperty("recovering");
    expect(position).not.toHaveProperty("nearestLedge");
    expect(position).toHaveProperty("blastZone");
  });

  it("is undefined off the end of the match", () => {
    expect(getStagePosition(makeReplay([]), 0, 0)).toBeUndefined();
  });
});

describe("on fixture replays", () => {
  const dir = resolve(import.meta.dirname, "../fixtures/replays");

  it("has isRecovering match every edge-guard span", async () => {
    let spans = 0;
    for (const file of readdirSync(dir)) {
      const replay = await parseReplay(readFileSync(resolve(dir, file)));
      const expected = new Map<number, PortIndex>();
      let start = 0;
      for (const event of computeEdgeGuardEvents(replay)) {
        if (event.kind === EdgeGuardEventKind.SituationEntered) {
          start = event.frameIndex;
          continue;
        }
        spans++;
        for (let i = start; i <= event.frameIndex; i++) {
          expected.set(i, event.recoveringPort);
        }
      }
      const wrong: string[] = [];
      for (const port of getSeatedPorts(replay)) {
        replay.frames.forEach((_, i) => {
          if (isRecovering(replay, port, i) !== (expected.get(i) === port)) {
            wrong.push(`${file} port ${port} frame ${i}`);
          }
        });
      }
      expect(wrong).toEqual([]);
    }
    expect(spans).toBeGreaterThan(0);
  });
});
