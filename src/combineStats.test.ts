import { readdirSync, readFileSync } from "node:fs";
import type { PortIndex } from "@hopskipnfall/rmgr";
import { describe, expect, it } from "vitest";
import {
  combineStats,
  computeRates,
  computeReasonDifferentials,
  mergeStats,
  type GameToCombine,
} from "./combineStats.js";
import { readReplay } from "./correctReplay.js";
import { createEmptyCounters, type RawCounters } from "./gameStats.js";
import { describeMatch, type MatchDetails } from "./matchDetails.js";
import { NeutralOpeningReason } from "./neutralHits.js";
import { analyzeMatch } from "./playByPlay.js";
import { DREAM_LAND_STAGE_ID } from "./stageGeometry.js";

const HYRULE_CASTLE_STAGE_ID = 5;

function matchOf(
  winnerPort: PortIndex | null,
  overrides: Partial<MatchDetails> = {},
): MatchDetails {
  return {
    stageId: DREAM_LAND_STAGE_ID,
    recordedAtEpochMillis: 0,
    frameCount: 3600,
    rules: "U",
    format: "U",
    players: [0, 1].map((port) => ({
      port: port as PortIndex,
      name: "",
      startStocks: 4,
      finalStocks: 1,
    })),
    winnerPort,
    unevenStockStart: false,
    ...overrides,
  };
}

const counters = (overrides: Partial<RawCounters>): RawCounters => ({
  ...createEmptyCounters(),
  ...overrides,
});

const own = counters({
  recoverySituations: 4,
  recoverySuccesses: 3,
  edgeGuardEffectivenessSum: 150,
  edgeGuardEffectivenessCount: 2,
  angelAvoidSituations: 2,
  angelAvoidSuccesses: 1,
  neutralHitsLanded: 9,
  stocksTaken: 3,
  killCombos: 1,
  combosList: [{ hitCount: 3, startDamage: 20, endDamage: 70 }],
  openingsWon: 4,
  openingsLost: 1,
  openingsWonByReason: { "whiff-punish": 3, trade: 1 },
  openingsLostByReason: { trade: 1 },
  openingsWonByMove: { bair: 4 },
  openingsWonByReversal: 1,
  damageDealtOnOpenings: 100,
  damageLeakOnOpenings: 10,
  openingsConvertedToKill: 2,
  zCancelAttempts: 8,
  zCancelSuccesses: 6,
  attacks: {
    neutral: { bair: 5 },
    combo: { uair: 2 },
    finisher: { fsmash: 1 },
    other: { jab: 3 },
  },
  microStats: { "smash-up": 1 },
});

const theirs = counters({ recoverySituations: 5, recoverySuccesses: 2 });

const onStage: GameToCombine = {
  match: matchOf(0),
  stats: { 0: own, 1: theirs },
  port: 0,
};
const offStage: GameToCombine = {
  ...onStage,
  match: matchOf(1, { stageId: HYRULE_CASTLE_STAGE_ID }),
};
const unevenWin: GameToCombine = {
  match: matchOf(0, { unevenStockStart: true }),
  port: 0,
};
const tie: GameToCombine = { match: matchOf(null), port: 0 };
const all = [onStage, offStage, unevenWin, tie];

describe("combineStats", () => {
  it("gives known sums and rates for one match", () => {
    const rates = computeRates(combineStats([onStage]));
    expect(rates).toMatchObject({
      totalGames: 1,
      analysedGames: 1,
      winRatePct: 100,
      recoveryPct: 75,
      edgeGuardEffectivenessAvg: 75,
      edgeGuardConversionKills: 3,
      edgeGuardConversionPct: 60,
      ledgeGetupPct: null,
      angelAvoidPct: 50,
      neutralHitsPerStock: 3,
      openingShare: 80,
      reversalWonPct: 25,
      reversalLostPct: 0,
      damagePerOpening: 25,
      leakPerOpening: 2.5,
      conversionToKillPct: 50,
      zCancelPct: 75,
      killComboHits: 3,
      killComboDamage: 50,
      totalMinutes: 1,
      openingsPerMinute: 5,
      attacks: own.attacks,
    });
  });

  it("takes nothing that needs the stage from a stage without analysis", () => {
    const combined = combineStats([offStage]);
    expect(combined).toMatchObject({
      totalGames: 1,
      losses: 1,
      analysedGames: 0,
      totalFrames: 0,
      recoveryTotal: 0,
      edgeGuardConversionTotal: 0,
      openingsWon: 0,
      angelAvoidTotal: 2,
      zCancelAttempts: 8,
      killCombos: 1,
      attacks: { neutral: {}, combo: {}, finisher: {}, other: {} },
      microStats: { "smash-up": 1 },
    });
  });

  it("counts neither uneven starts nor ties, and games without stats", () => {
    expect(combineStats([unevenWin, tie])).toMatchObject({
      totalGames: 2,
      analysedGames: 0,
      wins: 0,
      losses: 0,
    });
    expect(computeRates(combineStats([tie])).winRatePct).toBeNull();
  });

  it("skips what is not 1v1 or lacks the port", () => {
    const three = matchOf(0);
    const combined = combineStats([
      { match: { ...three, players: three.players.slice(0, 1) }, port: 0 },
      { match: three, port: 3 },
    ]);
    expect(combined).toMatchObject({ totalGames: 0, skippedGames: 2 });
  });

  it("does not depend on order, and merges like combining at once", () => {
    const whole = combineStats(all);
    expect(combineStats([...all].reverse())).toEqual(whole);
    for (let split = 0; split <= all.length; split++) {
      expect(
        mergeStats(
          combineStats(all.slice(0, split)),
          combineStats(all.slice(split)),
        ),
      ).toEqual(whole);
    }
    expect(JSON.parse(JSON.stringify(whole))).toStrictEqual(whole);
    expect(whole.openingsWonByReason).toEqual({ "whiff-punish": 3, trade: 1 });
  });

  it("leaves its input alone", () => {
    const before = structuredClone(all);
    combineStats([...all, ...all]);
    expect(all).toEqual(before);
  });

  it("compares the share of openings won and lost per reason", () => {
    const rows = computeReasonDifferentials(combineStats([onStage]));
    expect(rows.map((r) => r.reason).sort()).toEqual(
      Object.values(NeutralOpeningReason).sort(),
    );
    expect(rows.find((r) => r.reason === "trade")).toEqual({
      reason: "trade",
      wonPct: 25,
      lostPct: 100,
      differential: -75,
    });
  });

  it("takes analyzeMatch results from the fixtures", async () => {
    const dir = new URL("../fixtures/replays/", import.meta.url);
    const games: GameToCombine[] = [];
    for (const name of readdirSync(dir).slice(0, 3)) {
      const replay = await readReplay(readFileSync(new URL(name, dir)));
      const { stats } = analyzeMatch(replay);
      const match = describeMatch(replay);
      games.push({ match, stats, port: match.players[0]!.port });
    }
    const combined = combineStats(games);
    expect(combined.totalGames).toBe(3);
    expect(combined.analysedGames).toBe(3);
    expect(combined.wins + combined.losses).toBeLessThanOrEqual(3);
    expect(combined.openingsWon).toBe(
      games.reduce((n, g) => n + (g.stats?.[g.port]?.openingsWon ?? 0), 0),
    );
  });
});
