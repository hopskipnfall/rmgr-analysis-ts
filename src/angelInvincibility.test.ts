import { ActionStateId, type PortIndex, type Replay } from "@hopskipnfall/rmgr";
import { describe, expect, it } from "vitest";
import { computeAngelInvincibilityEvents } from "./angelInvincibility.js";

/**
 * Port 1 is on the respawn platform for frames 10 to 19. `opponent` gives port 0's combo count
 * and damage on each frame.
 */
function replay(
  opponent: (f: number) => { combo: number; damage: number },
): Replay {
  const frames = Array.from({ length: 200 }, (_, f) => {
    const { combo, damage } = opponent(f);
    const port = (actionStateId: number, comboHitCount: number, d: number) => ({
      state: { actionStateId, comboHitCount, damagePercent: d },
    });
    const platform = f >= 10 && f < 20;
    return {
      frame: f,
      ports: {
        0: port(ActionStateId.Idle, combo, damage),
        1: port(platform ? ActionStateId.ReviveWait : ActionStateId.Idle, 0, 0),
      },
    };
  });
  return { frames } as unknown as Replay;
}

function window(opponent: Parameters<typeof replay>[0]) {
  const end = computeAngelInvincibilityEvents(replay(opponent)).find(
    (e) => e.respawnPort === (1 as PortIndex) && e.hitsTaken !== undefined,
  );
  return [end?.kind, end?.hitsTaken, end?.damageTaken];
}

describe("hits taken during an angel window", () => {
  it("leaves out a combo that landed before the platform appeared", () => {
    expect(
      window((f) => ({ combo: f >= 5 && f < 30 ? 2 : 0, damage: 20 })),
    ).toEqual(["angel-avoid-success", 0, 0]);
  });

  it("counts a running combo that gets another hit, once", () => {
    expect(
      window((f) => ({
        combo: f < 5 ? 0 : f < 30 ? 1 : f < 40 ? 2 : 3,
        damage: f < 30 ? 10 : f < 40 ? 15 : 20,
      })),
    ).toEqual(["angel-avoid-failure", 1, 10]);
  });

  it("counts a combo that restarts without the count passing through zero", () => {
    expect(
      window((f) => ({
        combo: f >= 5 ? (f < 30 ? 3 : 1) : 0,
        damage: f < 30 ? 30 : 40,
      })),
    ).toEqual(["angel-avoid-failure", 1, 10]);
  });

  it("counts a hit on the frame the platform appears", () => {
    expect(
      window((f) => ({
        combo: f >= 10 && f < 30 ? 1 : 0,
        damage: f >= 10 ? 7 : 0,
      })),
    ).toEqual(["angel-avoid-failure", 1, 7]);
  });
});
