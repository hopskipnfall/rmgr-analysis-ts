import { readdirSync, readFileSync } from "node:fs";
import {
  GoodName,
  type Frame,
  type PortIndex,
  type Replay,
  type SlotType,
} from "@hopskipnfall/rmgr";
import { describe, expect, it } from "vitest";
import { readReplay } from "./correctReplay.js";
import { describeMatch } from "./matchDetails.js";

interface Seat {
  /** Stocks at the start and on the last frame, counting the one in play. */
  start: number;
  last: number;
}

function replayOf(
  seats: Seat[],
  options: { placements?: number[]; teams?: boolean; gameType?: number } = {},
): Replay {
  const frame = (pick: (seat: Seat) => number) =>
    ({
      ports: Object.fromEntries(
        seats.map((seat, port) => [
          port,
          { state: { stocksRemaining: pick(seat) - 1 } },
        ]),
      ),
    }) as unknown as Frame;
  return {
    header: { goodName: GoodName.SuperSmashBros_U, recordedAtEpochMillis: 5 },
    matchStart: {
      playerNames: ["a", "b", "", ""],
      slotType: [0, 1, 2, 3].map((p) =>
        seats[p] ? "human" : "empty",
      ) as unknown as SlotType[],
    },
    matchSettings: {
      stageId: 6,
      gameType: options.gameType ?? 2,
      stockCountSetting: 3,
      teamsEnabled: options.teams ?? false,
      characterId: [9, 0, 0, 0],
    },
    matchResult: options.placements ? { placements: options.placements } : null,
    frames: [frame((s) => s.start), frame((s) => s.last)],
  } as unknown as Replay;
}

const winner = (replay: Replay): PortIndex | null =>
  describeMatch(replay).winnerPort;

describe("describeMatch", () => {
  it("takes the last stock from the match result, which the frames never show", () => {
    const match = describeMatch(
      replayOf(
        [
          { start: 4, last: 2 },
          { start: 4, last: 1 },
        ],
        { placements: [1, -1, -1, -1] },
      ),
    );
    expect(match.players.map((p) => p.finalStocks)).toEqual([2, 0]);
    expect(match.players.map((p) => p.won)).toEqual([true, false]);
    expect(match.winnerPort).toBe(0);
    expect(match.unevenStockStart).toBe(false);
  });

  it("falls back to the last frame without a result", () => {
    expect(
      winner(
        replayOf([
          { start: 4, last: 1 },
          { start: 4, last: 3 },
        ]),
      ),
    ).toBe(1);
  });

  it("names no winner of a tie", () => {
    const match = describeMatch(
      replayOf([
        { start: 4, last: 2 },
        { start: 4, last: 2 },
      ]),
    );
    expect(match.winnerPort).toBeNull();
    expect(match.players.some((p) => "won" in p)).toBe(false);
  });

  it("names no winner of a match played for points", () => {
    const seats = [
      { start: 4, last: 3 },
      { start: 4, last: 1 },
    ];
    expect(winner(replayOf(seats, { gameType: 1 }))).toBeNull();
    expect(winner(replayOf(seats, { gameType: 3 }))).toBe(0);
  });

  it("names a winner from uneven starts only once the other is eliminated", () => {
    const seats = [
      { start: 4, last: 3 },
      { start: 2, last: 1 },
    ];
    expect(winner(replayOf(seats))).toBeNull();
    const finished = describeMatch(
      replayOf(seats, { placements: [-1, 0, -1, -1] }),
    );
    expect(finished.unevenStockStart).toBe(true);
    expect(finished.winnerPort).toBe(1);
  });

  it("handles more than two players, but not teams", () => {
    const seats = [
      { start: 4, last: 1 },
      { start: 4, last: 2 },
      { start: 4, last: 1 },
    ];
    expect(describeMatch(replayOf(seats)).players).toHaveLength(3);
    expect(winner(replayOf(seats))).toBe(1);
    expect(winner(replayOf(seats, { teams: true }))).toBeNull();
  });

  it("survives JSON and agrees with the match result on the fixtures", async () => {
    const dir = new URL("../fixtures/replays/", import.meta.url);
    for (const name of readdirSync(dir).slice(0, 4)) {
      const replay = await readReplay(readFileSync(new URL(name, dir)));
      const match = describeMatch(replay);
      expect(JSON.parse(JSON.stringify(match))).toStrictEqual(match);
      expect(match.players).toHaveLength(2);
      for (const player of match.players) {
        const placement = replay.matchResult?.placements[player.port];
        if (placement !== undefined) {
          expect(player.finalStocks).toBe(placement + 1);
        }
      }
    }
  });
});
