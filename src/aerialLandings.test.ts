import { ActionStateId, GoodName, type Replay } from "@hopskipnfall/rmgr";
import { describe, expect, it } from "vitest";
import {
  computeAerialLandings,
  supportsAerialLandings,
} from "./aerialLandings.js";

const PIKACHU = 0x09;
const JIGGLYPUFF = 0x0a;
const LINK_JP = 0x27;
const FALL = 0x01a;

interface Step {
  readonly action: number;
  readonly frames: number;
  readonly grounded?: boolean;
  readonly hitstun?: number;
  /** Stay in place, as in hitlag. */
  readonly frozen?: boolean;
}

function landings(characterId: number, steps: Step[], zCancel = 0) {
  let y = 1000;
  let counter = 0;
  let last = -1;
  const states = steps.flatMap((step) =>
    Array.from({ length: step.frames }, () => {
      counter = step.action === last ? counter + 1 : 0;
      last = step.action;
      if (!step.frozen) y -= 10;
      return {
        characterId,
        actionStateId: step.action,
        actionFrameCounter: counter,
        positionX: 0,
        positionY: y,
        grounded: step.grounded ?? false,
        hitstunCounter: step.hitstun ?? 0,
      };
    }),
  );
  const idle = { characterId: 0, actionStateId: ActionStateId.Idle };
  const replay = {
    header: {},
    matchStart: { slotType: ["human", "human", "empty", "empty"] },
    matchSettings: {
      characterId: [characterId, 0, 0, 0],
      gameplaySettings: { zCancel },
    },
    frames: states.map((state, frame) => ({
      frame,
      ports: { 0: { state }, 1: { state: idle } },
    })),
  } as unknown as Replay;
  return computeAerialLandings(replay);
}

const air = (action: number, frames: number): Step => ({ action, frames });
const ground = (action: number, frames: number): Step => ({
  action,
  frames,
  grounded: true,
});
const { Bair, Dair, Uair, LandingHeavy, LandingAirX, LandingAirLw, Idle } =
  ActionStateId;

describe("computeAerialLandings", () => {
  it("counts a landing that skipped the lag as Z-cancelled", () => {
    expect(
      landings(PIKACHU, [air(Bair, 15), ground(LandingHeavy, 4)]),
    ).toMatchObject([
      {
        port: 0,
        move: "bair",
        frameIndex: 15,
        outcome: "z-cancelled",
        lagFrames: 0,
        countsForZCancelRate: true,
      },
    ]);
  });

  it("counts a landing stuck in the animation as missed", () => {
    expect(
      landings(PIKACHU, [
        air(Bair, 15),
        ground(LandingAirX, 16),
        ground(Idle, 5),
      ]),
    ).toMatchObject([
      {
        endFrameIndex: 30,
        outcome: "missed",
        lagFrames: 16,
        countsForZCancelRate: true,
      },
    ]);
  });

  it("still counts a miss that got them hit", () => {
    const punished = [
      air(Bair, 15),
      ground(LandingAirX, 6),
      { ...air(ActionStateId.DamageAir1, 10), hitstun: 10 },
    ];
    expect(landings(PIKACHU, punished)[0]?.outcome).toBe("missed");
  });

  it("does not count sliding off the edge out of the landing", () => {
    expect(
      landings(PIKACHU, [air(Bair, 15), ground(LandingAirX, 2), air(FALL, 10)]),
    ).toMatchObject([
      { outcome: "edge-cancelled", lagFrames: 2, countsForZCancelRate: false },
    ]);
  });

  it("does not count aerials that had no landing lag to cancel", () => {
    const outcome = (move: number, frames: number) =>
      landings(PIKACHU, [air(move, frames), ground(LandingHeavy, 4)])[0];
    // Pikachu's up air never has any.
    expect(outcome(Uair, 10)).toMatchObject({
      outcome: "no-lag",
      countsForZCancelRate: false,
    });
    // Its back air has it only while the attack is out.
    expect(outcome(Bair, 5)?.outcome).toBe("no-lag");
    expect(outcome(Bair, 30)?.outcome).toBe("no-lag");
  });

  it("does not let hitlag move the window", () => {
    const steps = [
      air(Bair, 12),
      { ...air(Bair, 12), frozen: true },
      air(Bair, 3),
      ground(LandingHeavy, 4),
    ];
    expect(landings(PIKACHU, steps)[0]?.outcome).toBe("z-cancelled");
  });

  it("leaves Jigglypuff's down air out of the rate, whichever way it lands", () => {
    for (const landing of [LandingAirLw, LandingHeavy]) {
      const [result] = landings(JIGGLYPUFF, [
        air(Dair, 15),
        ground(landing, 8),
        ground(Idle, 5),
      ]);
      expect(result?.move).toBe("dair");
      expect(result?.countsForZCancelRate).toBe(false);
    }
  });

  it("skips fighters and settings it does not know the rules for", () => {
    const steps = [air(Bair, 15), ground(LandingHeavy, 4)];
    expect(landings(LINK_JP, steps)).toEqual([]);
    const auto = 3;
    expect(landings(PIKACHU, steps, auto)).toEqual([]);
    const melee = 2;
    expect(landings(PIKACHU, steps, melee)).toHaveLength(1);
  });

  it("does not take the Japanese game's Link for the US one", () => {
    const replay = (goodName: string) =>
      ({
        header: { goodName },
        matchSettings: { characterId: [0x05, 0x09, 0, 0] },
      }) as unknown as Replay;
    const jp = replay(GoodName.SuperSmashBros_J);
    expect(supportsAerialLandings(jp, 0)).toBe(false);
    expect(supportsAerialLandings(jp, 1)).toBe(true);
    expect(supportsAerialLandings(replay(GoodName.SuperSmashBros_U), 0)).toBe(
      true,
    );
  });
});
