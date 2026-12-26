import { readFileSync, readdirSync } from "node:fs";
import { resolve } from "node:path";
import {
  ActionStateId,
  GoodName,
  getSeatedPorts,
  parseReplay,
  type PortIndex,
  type Replay,
} from "@hopskipnfall/rmgr";
import { describe, expect, it, vi } from "vitest";
import { computeAerialLandings } from "./aerialLandings.js";
import { computeAngelInvincibilityEvents } from "./angelInvincibility.js";
import { computeAttacks } from "./attackLog.js";
import { computeJigglypuffFThrowEvents } from "./characterMeta.js";
import { computeClassifiedSituations } from "./classifiedSituations.js";
import { improveComboMeter } from "./comboMeter.js";
import { readReplay } from "./correctReplay.js";
import {
  computeComboEscapeGaps,
  computeCombos,
  computeKillCombos,
  computeRollEscapeGaps,
  countAttacks,
} from "./combos.js";
import { assessDesync, DESYNC_MIN_FRAMES } from "./desyncHeuristic.js";
import { extractAllHitsWithDI } from "./di.js";
import { computeEdgeGuardEvents } from "./edgeGuard.js";
import { computeRawCountersForPort } from "./gameStats.js";
import { computeLedgeTrapEvents } from "./ledgeTrap.js";
import {
  computeAdvantageTimeline,
  findStockLossFrames,
} from "./matchTimeline.js";
import {
  classifyNeutralOpening,
  computeNeutralHitEvents,
} from "./neutralHits.js";
import {
  AnalysisPart,
  analyzeMatch,
  type MatchAnalysis,
  type PlayEvent,
} from "./playByPlay.js";
import { DREAM_LAND_STAGE_ID } from "./stageGeometry.js";

// Spies that keep the real behaviour, to see what a call runs.
vi.mock("./aerialLandings.js", { spy: true });
vi.mock("./attackLog.js", { spy: true });
vi.mock("./classifiedSituations.js", { spy: true });
vi.mock("./comboMeter.js", { spy: true });
vi.mock("./combos.js", { spy: true });
vi.mock("./desyncHeuristic.js", { spy: true });
vi.mock("./di.js", { spy: true });
vi.mock("./gameStats.js", { spy: true });
vi.mock("./ledgeTrap.js", { spy: true });
vi.mock("./matchTimeline.js", { spy: true });
vi.mock("./neutralHits.js", { spy: true });

const IDLE = 0x00a;
const CLIFF_CATCH = 0x054;

interface Fighter {
  readonly action?: number;
  readonly x?: number;
  readonly y?: number;
  readonly grounded?: boolean;
  readonly hitstun?: number;
  readonly damage?: number;
  readonly combo?: number;
  readonly stocks?: number;
  /** Records the pad, with this on the stick. */
  readonly stickX?: number;
}

/** `count` identical frames. */
function hold(
  count: number,
  a: Fighter,
  b: Fighter,
): (readonly [Fighter, Fighter])[] {
  return Array.from({ length: count }, () => [a, b] as const);
}

function makeReplay(
  script: (readonly [Fighter, Fighter])[],
  options: {
    stageId?: number;
    seated?: number;
    characters?: number[];
    /** -1 for a fighter who lost their last stock. */
    placements?: number[];
  } = {},
): Replay {
  const characters = options.characters ?? [1, 0, 0, 0];
  const seated = options.seated ?? 2;
  const state = (port: PortIndex, frame: number, f: Fighter) => ({
    frame,
    port,
    characterId: characters[port]!,
    actionStateId: f.action ?? IDLE,
    positionX: f.x ?? (port === 0 ? -200 : 200),
    positionY: f.y ?? 0,
    facingDirection: port === 0 ? 1 : -1,
    velocityX: 0,
    velocityY: 0,
    damagePercent: f.damage ?? 0,
    stocksRemaining: f.stocks ?? 3,
    jumpsRemaining: 1,
    grounded: f.grounded ?? true,
    hurtboxState: 0,
    hitstunCounter: f.hitstun ?? 0,
    actionFrameCounter: 0,
    comboHitCount: f.combo ?? 0,
    comboDamage: f.damage ?? 0,
  });
  const input = (port: PortIndex, frame: number, f: Fighter) =>
    f.stickX === undefined
      ? undefined
      : { frame, port, buttons: 0, stickX: f.stickX, stickY: 0 };
  return {
    header: { goodName: GoodName.SuperSmashBros_U },
    matchStart: {
      playerNames: ["A", "B", "", ""],
      slotType: [0, 1, 2, 3].map((p) => (p < seated ? "human" : "empty")),
    },
    matchSettings: {
      stageId: options.stageId ?? DREAM_LAND_STAGE_ID,
      characterId: characters,
      stockCountSetting: 3,
    },
    frames: script.map(([a, b], frame) => ({
      frame,
      ports: {
        0: { state: state(0, frame, a), input: input(0, frame, a) },
        1: { state: state(1, frame, b), input: input(1, frame, b) },
        // Ports with frame data are the seated ones.
        ...(seated > 2 ? { 2: { state: state(2, frame, b) } } : {}),
      },
      items: [],
    })),
    matchResult: options.placements ? { placements: options.placements } : null,
  } as unknown as Replay;
}

const hit = (damage: number, combo: number, extra: Fighter = {}): Fighter => ({
  action: ActionStateId.DamageAir1,
  hitstun: 10,
  damage,
  combo,
  grounded: false,
  ...extra,
});
const attack: Fighter = { action: ActionStateId.FSmash1 };
const offstage: Fighter = { x: 4000, y: -200, grounded: false };

function ofKind<K extends PlayEvent["kind"]>(replay: Replay, kind: K) {
  return analyzeMatch(replay).events.filter(
    (e): e is Extract<PlayEvent, { kind: K }> => e.kind === kind,
  );
}

/** Two hits, then the victim lands and stands. */
const twoHits = [
  ...hold(10, {}, {}),
  ...hold(5, attack, hit(10, 1)),
  ...hold(5, attack, hit(20, 2)),
  ...hold(60, {}, { damage: 20 }),
];

const knockedOff = [
  ...hold(10, {}, {}),
  ...hold(5, attack, hit(50, 1, offstage)),
  ...hold(10, {}, { ...offstage, action: ActionStateId.Fall, damage: 50 }),
];

const onLedge = [
  ...hold(10, {}, {}),
  ...hold(10, {}, { action: CLIFF_CATCH, x: 2400, y: -100, grounded: false }),
];

describe("analyzeMatch events", () => {
  it("reports a neutral hit", () => {
    expect(ofKind(makeReplay(twoHits), "neutral-hit")).toMatchObject([
      { startFrameIndex: 10, attackerPort: 0, victimPort: 1 },
    ]);
  });

  it("reports a combo", () => {
    expect(ofKind(makeReplay(twoHits), "combo")).toMatchObject([
      {
        startFrameIndex: 10,
        endFrameIndex: 19,
        attackerPort: 0,
        victimPort: 1,
        hitCount: 2,
        killed: false,
      },
    ]);
  });

  it("reports a gap the victim could have escaped in", () => {
    const replay = makeReplay([
      ...hold(10, {}, {}),
      ...hold(5, attack, hit(10, 1)),
      ...hold(4, {}, { damage: 10, action: ActionStateId.Fall }),
      ...hold(5, attack, hit(20, 1)),
      ...hold(60, {}, { damage: 20 }),
    ]);
    expect(ofKind(replay, "combo-gap")).toMatchObject([
      {
        source: "combo",
        startFrameIndex: 15,
        endFrameIndex: 18,
        actionableFrameCount: 4,
        attackerPort: 0,
        victimPort: 1,
      },
    ]);
  });

  it("reports one edge guard for a recovery, and the stock it cost", () => {
    const replay = makeReplay([
      ...knockedOff,
      ...hold(5, {}, { action: ActionStateId.DeadD, stocks: 2 }),
    ]);
    expect(ofKind(replay, "edge-guard")).toMatchObject([
      {
        startFrameIndex: 15,
        endFrameIndex: 25,
        recoveringPort: 1,
        edgeGuardingPort: 0,
        outcome: "recovery-failure",
        missedLedgeHog: false,
      },
    ]);
    expect(ofKind(replay, "stock-loss")).toMatchObject([
      { startFrameIndex: 25, port: 1, opponentPort: 0 },
    ]);
  });

  it("settles an edge guard that ends the match by who lost their last stock", () => {
    const outcome = (placements: number[]) =>
      ofKind(makeReplay(knockedOff, { placements }), "edge-guard")[0]?.outcome;
    expect(outcome([1, -1, 0, 0])).toBe("recovery-failure");
    // The recovering player is still in the air.
    expect(outcome([-1, 1, 0, 0])).toBe("unresolved");
  });

  it("reports the stock that ends the match once", () => {
    const lost = { placements: [1, -1, 0, 0] };
    const last = [...hold(20, {}, { stocks: 0 })];
    const expected = [{ startFrameIndex: 19, port: 1, opponentPort: 0 }];
    expect(ofKind(makeReplay(last, lost), "stock-loss")).toMatchObject(
      expected,
    );
    expect(ofKind(makeReplay(last), "stock-loss")).toEqual([]);
    const counted = [
      ...hold(19, {}, { stocks: 0 }),
      ...hold(1, {}, { stocks: -1 }),
    ];
    expect(ofKind(makeReplay(counted, lost), "stock-loss")).toMatchObject(
      expected,
    );
    expect(ofKind(makeReplay(counted, lost), "stock-loss")).toHaveLength(1);
  });

  it("leaves an edge guard unresolved when the match ends some other way", () => {
    const [edgeGuard] = ofKind(makeReplay(knockedOff), "edge-guard");
    expect(edgeGuard?.outcome).toBe("unresolved");
    expect(edgeGuard).not.toHaveProperty("missedLedgeHog");
  });

  it("reports one ledge trap for a getup", () => {
    const replay = makeReplay([...onLedge, ...hold(40, {}, { x: 1500 })]);
    expect(ofKind(replay, "ledge-trap")).toMatchObject([
      {
        startFrameIndex: 10,
        endFrameIndex: 49,
        ledgePort: 1,
        trapPort: 0,
        outcome: "getup-success",
      },
    ]);
  });

  it("settles a ledge trap that ends the match by who lost their last stock", () => {
    const outcome = (placements: number[]) =>
      ofKind(makeReplay(onLedge, { placements }), "ledge-trap")[0]?.outcome;
    expect(outcome([1, -1, 0, 0])).toBe("getup-failure");
    expect(outcome([-1, 1, 0, 0])).toBe("getup-success");
  });

  it("leaves a ledge trap unresolved when the match ends some other way", () => {
    expect(ofKind(makeReplay(onLedge), "ledge-trap")).toMatchObject([
      { outcome: "unresolved", endFrameIndex: 19 },
    ]);
  });
});

describe("analyzeMatch stats at the end of a match", () => {
  const stats = (
    script: (readonly [Fighter, Fighter])[],
    placements?: number[],
  ) => analyzeMatch(makeReplay(script, { placements })).stats!;
  const lost = [1, -1, 0, 0];

  it("counts the stock that ends the match", () => {
    const last = hold(20, {}, { stocks: 0 });
    expect(stats(last, lost)[0]?.stocksTaken).toBe(1);
    expect(stats(last)[0]?.stocksTaken).toBe(0);
    const counted = [...last, ...hold(1, {}, { stocks: -1 })];
    expect(stats(counted, lost)[0]?.stocksTaken).toBe(1);
  });

  it("counts the combo that ends the match as a kill", () => {
    const combo = [1, 2, 3].flatMap((n) =>
      hold(5, attack, hit(n * 10, n, { stocks: 0 })),
    );
    const script = [...hold(10, {}, { stocks: 0 }), ...combo];
    expect(stats(script, lost)[0]?.killCombos).toBe(1);
    expect(stats(script)[0]?.killCombos).toBe(0);
    // Out of hitstun and still falling when the match ends.
    const falling = hold(5, {}, { damage: 30, stocks: 0, grounded: false });
    expect(stats([...script, ...falling], lost)[0]?.killCombos).toBe(1);
    expect(stats([...script, ...falling])[0]?.killCombos).toBe(0);
  });

  it("leaves out an edge guard the end of the match cut off", () => {
    expect(stats(knockedOff)[1]?.recoverySituations).toBe(0);
    expect(stats(knockedOff)[0]?.edgeGuardEffectivenessCount).toBe(0);
    expect(stats(knockedOff, lost)[1]).toMatchObject({
      recoverySituations: 1,
      recoverySuccesses: 0,
    });
  });

  it("leaves out a ledge trap the end of the match cut off", () => {
    expect(stats(onLedge)[1]?.ledgeGetupSituations).toBe(0);
    expect(stats(onLedge)[0]?.ledgeTrapSituations).toBe(0);
    expect(stats(onLedge, [-1, 1, 0, 0])[1]).toMatchObject({
      ledgeGetupSituations: 1,
      ledgeGetupSuccesses: 1,
    });
  });
});

describe("analyzeMatch timeline", () => {
  it("covers the match with who had the advantage", () => {
    const { timeline, events } = analyzeMatch(makeReplay(twoHits));
    const opening = events.find((e) => e.kind === "neutral-hit")!;
    expect(timeline).toEqual([
      { startFrameIndex: 0, endFrameIndex: 9, advantagePort: null },
      {
        startFrameIndex: 10,
        endFrameIndex: opening.endFrameIndex,
        advantagePort: 0,
      },
      ...(opening.endFrameIndex < 79
        ? [
            {
              startFrameIndex: opening.endFrameIndex + 1,
              endFrameIndex: 79,
              advantagePort: null,
            },
          ]
        : []),
    ]);
  });
});

describe("analyzeMatch support", () => {
  it("omits what needs Dream Land's ground on other stages", () => {
    const result = analyzeMatch(makeReplay(twoHits, { stageId: 0x00 }));
    expect(result.supported.neutralHits).toEqual({
      supported: false,
      reason: "stage",
    });
    expect(result.supported.combos).toEqual({ supported: true });
    expect(result.events.map((e) => e.kind)).toEqual(["combo"]);
    expect(result.stats?.[0]).toHaveProperty("killCombos");
    expect(result.stats?.[0]).not.toHaveProperty("openingsWon");
    expect(result.stats?.[0]).not.toHaveProperty("recoverySituations");
  });

  it("analyzes only 1v1 matches", () => {
    const result = analyzeMatch(makeReplay(twoHits, { seated: 3 }));
    expect(result.supported.stats).toEqual({
      supported: false,
      reason: "not-1v1",
    });
    expect(result.events).toEqual([]);
    expect(result).not.toHaveProperty("stats");
  });

  it("checks for desync only where the check was validated", () => {
    const long = hold(DESYNC_MIN_FRAMES, {}, {});
    const replay = (script: typeof long, gameFamily = "smash64") => {
      const made = makeReplay(script);
      return { ...made, header: { ...made.header, gameFamily } } as Replay;
    };
    expect(analyzeMatch(replay(long)).desync).toMatchObject({
      verdict: "good",
      frameCount: DESYNC_MIN_FRAMES,
    });
    const short = analyzeMatch(replay(long.slice(1)));
    expect(short.supported.desync).toEqual({
      supported: false,
      reason: "too-short",
    });
    expect(short).not.toHaveProperty("desync");
    expect(analyzeMatch(replay(long, "other")).supported.desync).toEqual({
      supported: false,
      reason: "game",
    });
  });

  it("says when neither fighter has recovery verdicts", () => {
    const result = analyzeMatch(
      makeReplay(twoHits, { characters: [0x34, 0x34, 0, 0] }),
    );
    expect(result.supported.recoveryVerdicts).toEqual({
      supported: false,
      reason: "fighter",
    });
  });
});

describe("analyzeMatch event details", () => {
  it("says how and at what damage a stock was lost, and to what", () => {
    const replay = makeReplay([
      ...hold(10, {}, {}),
      ...hold(5, attack, hit(50, 1, offstage)),
      ...hold(10, {}, hit(50, 1, offstage)),
      ...hold(5, {}, { action: ActionStateId.DeadD, stocks: 2, damage: 50 }),
    ]);
    const [attackThatKilled] = analyzeMatch(replay).attacks!;
    expect(ofKind(replay, "stock-loss")).toMatchObject([
      {
        damagePercent: 50,
        deathDirection: "bottom",
        finisher: {
          move: attackThatKilled!.move,
          startFrameIndex: attackThatKilled!.startFrameIndex,
          finish: "kill",
        },
      },
    ]);
  });

  it("reads the death of the last stock where the recording shows it", () => {
    const replay = makeReplay(
      [
        ...hold(10, {}, { stocks: 0 }),
        ...hold(5, {}, { action: ActionStateId.DeadU, stocks: 0, damage: 90 }),
      ],
      { placements: [1, -1, 0, 0] },
    );
    expect(ofKind(replay, "stock-loss")).toMatchObject([
      { startFrameIndex: 14, deathDirection: "top", damagePercent: 90 },
    ]);
  });

  it("does not guess how the stock that ends the match was lost", () => {
    const replay = makeReplay(hold(20, {}, { stocks: 0, damage: 80 }), {
      placements: [1, -1, 0, 0],
    });
    const [loss] = ofKind(replay, "stock-loss");
    expect(loss).toMatchObject({ damagePercent: 80 });
    expect(loss).not.toHaveProperty("deathDirection");
    expect(loss).not.toHaveProperty("finisher");
  });

  it("says where an edge guard found the recovering fighter", () => {
    expect(ofKind(makeReplay(knockedOff), "edge-guard")).toMatchObject([
      {
        startX: 4000,
        startY: -200,
        jumpsRemaining: 1,
        recoveringDamage: 50,
      },
    ]);
  });

  it("reports DI for players whose input is known", () => {
    const rest = { stickX: 0 };
    const replay = makeReplay([
      ...hold(10, rest, rest),
      ...hold(3, rest, hit(10, 1, rest)),
      ...hold(5, rest, hit(10, 1, { stickX: -80 })),
      ...hold(20, rest, { damage: 10, stickX: 0 }),
    ]);
    const result = analyzeMatch(replay);
    expect(result.supported.di).toEqual({ supported: true, ports: [0, 1] });
    expect(ofKind(replay, "hit-di")).toMatchObject([
      {
        startFrameIndex: 10,
        attackerPort: 0,
        victimPort: 1,
        damageDealt: 10,
        inputCount: 1,
        activationFrameIndices: [13],
        direction: "left",
      },
    ]);
  });

  it("has no DI without the input", () => {
    const none = analyzeMatch(makeReplay(twoHits));
    expect(none.supported.di).toEqual({ supported: false, reason: "input" });
    expect(none.events.some((e) => e.kind === "hit-di")).toBe(false);
  });
});

/** Two hits, a grab and throw, then a hit the original meter counts from one again. */
const throughAGrab = [
  ...hold(10, {}, {}),
  ...hold(5, attack, hit(10, 1)),
  ...hold(5, attack, hit(20, 2)),
  ...hold(5, { action: ActionStateId.GrabWait }, { action: 0x0ac, damage: 20 }),
  ...hold(5, {}, { action: 0x0b9, damage: 20, grounded: false }),
  ...hold(5, attack, hit(30, 1)),
  ...hold(60, {}, { damage: 30 }),
];

describe("analyzeMatch and the detectors with any loading of a replay", () => {
  const characters = [0x0a, 0x00, 0, 0];
  const load = () => makeReplay(throughAGrab, { characters });
  const convert = () => improveComboMeter(load());

  it("counts a combo through a grab", () => {
    const [combo, ...rest] = computeCombos(load());
    expect(rest).toEqual([]);
    expect(combo?.hitCount).toBe(3);
  });

  it("gives the same results for a raw and a converted replay", () => {
    expect(analyzeMatch(load())).toStrictEqual(analyzeMatch(convert()));
  });

  it.each([
    ["computeCombos", (r: Replay) => computeCombos(r)],
    ["computeKillCombos", (r: Replay) => computeKillCombos(r)],
    ["computeComboEscapeGaps", (r: Replay) => computeComboEscapeGaps(r)],
    ["computeRollEscapeGaps", (r: Replay) => computeRollEscapeGaps(r)],
    ["countAttacks", (r: Replay) => countAttacks(r, 0, 1, 10, 39)],
    ["computeAttacks", (r: Replay) => computeAttacks(r)],
    ["computeNeutralHitEvents", (r: Replay) => computeNeutralHitEvents(r)],
    [
      "classifyNeutralOpening",
      (r: Replay) => classifyNeutralOpening(r, 35, 1, 0),
    ],
    ["computeAngel…Events", (r: Replay) => computeAngelInvincibilityEvents(r)],
    [
      "computeJigglypuff…Events",
      (r: Replay) => computeJigglypuffFThrowEvents(r),
    ],
    [
      "computeRawCountersForPort",
      (r: Replay) => computeRawCountersForPort(r, 0),
    ],
  ])("%s does too", (_, detect) => {
    expect(detect(load())).toStrictEqual(detect(convert()));
  });

  it("converts a replay once", () => {
    const replay = load();
    const converted = improveComboMeter(replay);
    expect(converted).not.toBe(replay);
    expect(improveComboMeter(replay)).toBe(converted);
    expect(improveComboMeter(converted)).toBe(converted);
  });
});

const detectors = [
  computeAerialLandings,
  computeAttacks,
  computeClassifiedSituations,
  improveComboMeter,
  computeCombos,
  countAttacks,
  computeComboEscapeGaps,
  computeRollEscapeGaps,
  assessDesync,
  extractAllHitsWithDI,
  computeRawCountersForPort,
  computeLedgeTrapEvents,
  computeAdvantageTimeline,
  computeNeutralHitEvents,
];

const EVENT_PARTS: Record<PlayEvent["kind"], AnalysisPart> = {
  "neutral-hit": AnalysisPart.NeutralHits,
  combo: AnalysisPart.Combos,
  "combo-gap": AnalysisPart.ComboGaps,
  "edge-guard": AnalysisPart.EdgeGuards,
  "ledge-trap": AnalysisPart.LedgeTraps,
  "stock-loss": AnalysisPart.StockLosses,
  "aerial-landing": AnalysisPart.AerialLandings,
  "hit-di": AnalysisPart.HitDI,
};

/** What `analyzeMatch` should give when asked for one part, going by the full result. */
function onlyPart(full: MatchAnalysis, part: AnalysisPart) {
  const { analysisVersion, match, supported } = full;
  const events = full.events
    .filter((e) => EVENT_PARTS[e.kind] === part)
    .map((e) => {
      if (e.kind !== "stock-loss") return e;
      const loss = { ...e };
      delete (loss as { finisher?: unknown }).finisher;
      return loss;
    });
  return {
    analysisVersion,
    parts: [part],
    match,
    supported,
    events,
    ...(part === "attacks" ? { attacks: full.attacks } : {}),
    ...(part === "timeline" ? { timeline: full.timeline } : {}),
    ...(part === "stats" ? { stats: full.stats } : {}),
    ...(part === "desync" && full.desync ? { desync: full.desync } : {}),
  };
}

const replayDir = resolve(import.meta.dirname, "../fixtures/replays");
const vanillaPath = resolve(
  import.meta.dirname,
  "../fixtures/vanilla/smash64-u-George-Harold.rmgr",
);
const vanillaBytes = () => new Uint8Array(readFileSync(vanillaPath));

describe("analyzeMatch parts", () => {
  it("runs no detector when asked for none", () => {
    const replay = makeReplay(throughAGrab);
    vi.clearAllMocks();
    const result = analyzeMatch(replay, { parts: [] });
    for (const detector of detectors) expect(detector).not.toHaveBeenCalled();
    expect(result.parts).toEqual([]);
    expect(result.events).toEqual([]);
    expect(Object.keys(result).sort()).toEqual([
      "analysisVersion",
      "events",
      "match",
      "parts",
      "supported",
    ]);
    expect(result.supported).toEqual(analyzeMatch(replay).supported);
  });

  it("lists all of them by default", () => {
    expect(analyzeMatch(makeReplay(twoHits)).parts).toEqual(
      Object.values(AnalysisPart),
    );
  });

  it("gives each part the same content alone as with the rest", async () => {
    const vanilla = await readReplay(vanillaBytes());
    const full = analyzeMatch(vanilla);
    expect(full.events.some((e) => e.kind === "hit-di")).toBe(true);
    for (const part of Object.values(AnalysisPart)) {
      // A copy, so that nothing is left over from the full analysis.
      expect(
        analyzeMatch({ ...vanilla }, { parts: [part] }),
        part,
      ).toStrictEqual(onlyPart(full, part));
    }
  }, 60_000);
});

describe("analyzeMatch on a vanilla replay", () => {
  it("is the same from parseReplay and readReplay", async () => {
    const raw = analyzeMatch(await parseReplay(vanillaBytes()));
    expect(raw).toStrictEqual(analyzeMatch(await readReplay(vanillaBytes())));
    const combos = raw.events.flatMap((e) =>
      e.kind === "combo" ? [e.hitCount] : [],
    );
    expect(combos).toHaveLength(36);
    expect(Math.max(...combos)).toBe(7);
  }, 60_000);
});

describe("analyzeMatch on the bundled replays", () => {
  it("agrees with the functions it is built from and survives JSON", async () => {
    const totals: Partial<Record<PlayEvent["kind"], number>> = {};
    for (const name of readdirSync(replayDir)) {
      if (!name.endsWith(".rmgr")) continue;
      const replay = await readReplay(
        new Uint8Array(readFileSync(resolve(replayDir, name))),
      );
      const result = analyzeMatch(replay);
      expect(JSON.parse(JSON.stringify(result))).toStrictEqual(result);

      const losses = result.events.flatMap((e) =>
        e.kind === "stock-loss" ? [e] : [],
      );
      // Every kill in the attack list is the finisher of one of the stock losses.
      expect(losses.filter((e) => e.finisher?.finish === "kill").length).toBe(
        result.attacks!.filter((a) => a.finish === "kill").length,
      );
      for (const loss of losses) {
        if (loss.startFrameIndex < replay.frames.length - 1) {
          expect(loss.deathDirection, name).toBeDefined();
        }
      }

      const starts = result.events.map((e) => e.startFrameIndex);
      expect(starts).toEqual([...starts].sort((a, b) => a - b));
      for (const e of result.events) {
        totals[e.kind] = (totals[e.kind] ?? 0) + 1;
      }
      const of = <K extends PlayEvent["kind"]>(kind: K) =>
        result.events.filter(
          (e): e is Extract<PlayEvent, { kind: K }> => e.kind === kind,
        );

      expect(
        of("neutral-hit").map((e) => [
          e.startFrameIndex,
          e.attackerPort,
          e.victimPort,
        ]),
      ).toEqual(
        computeNeutralHitEvents(replay).map((e) => [
          e.frameIndex,
          e.attackerPort,
          e.victimPort,
        ]),
      );

      expect(
        of("combo").map((e) => [
          e.startFrameIndex,
          e.endFrameIndex,
          e.attackerPort,
          e.hitCount,
          e.killed,
        ]),
      ).toEqual(
        computeCombos(replay).map((c) => [
          c.startFrameIndex,
          c.endFrameIndex,
          c.attackerPort,
          c.hitCount,
          c.killed,
        ]),
      );

      const edgeEvents = computeEdgeGuardEvents(replay);
      expect(
        of("edge-guard").flatMap((e) => [
          [e.startFrameIndex, e.recoveringPort, e.edgeGuardingPort],
          [e.endFrameIndex, e.recoveringPort, e.edgeGuardingPort],
        ]),
      ).toEqual(
        edgeEvents.map((e) => [
          e.frameIndex,
          e.recoveringPort,
          e.edgeGuardingPort,
        ]),
      );
      expect(of("edge-guard").map((e) => e.damageDealt)).toEqual(
        computeClassifiedSituations(replay).map((s) => s.damageDealtByGuarder),
      );

      expect(
        of("ledge-trap").flatMap((e) => [
          [e.startFrameIndex, e.ledgePort, e.trapPort],
          [e.endFrameIndex, e.ledgePort, e.trapPort],
        ]),
      ).toEqual(
        computeLedgeTrapEvents(replay).map((e) => [
          e.frameIndex,
          e.ledgePort,
          e.trapPort,
        ]),
      );

      const [first, second] = getSeatedPorts(replay) as [PortIndex, PortIndex];
      // The stock that ends the match is known only from the match result.
      const placements = replay.matchResult?.placements ?? [];
      expect(of("stock-loss").map((e) => [e.startFrameIndex, e.port])).toEqual([
        ...findStockLossFrames(replay, first, second).map((m) => [
          m.frameIndex,
          m.side === "perspective" ? first : second,
        ]),
        ...[first, second]
          .filter((port) => placements[port] === -1)
          .map((port) => [replay.frames.length - 1, port]),
      ]);

      const comboGaps = computeComboEscapeGaps(replay);
      expect(of("combo-gap")).toHaveLength(
        comboGaps.length +
          computeRollEscapeGaps(replay, undefined, comboGaps).length,
      );

      const assessment = assessDesync(replay);
      if (assessment.applicable) {
        const { applicable, ...expected } = assessment;
        expect(applicable).toBe(true);
        expect(result.desync).toEqual(expected);
      } else {
        expect(result).not.toHaveProperty("desync");
      }

      for (const port of [first, second]) {
        expect(result.stats?.[port]).toStrictEqual(
          computeRawCountersForPort(replay, port),
        );
      }
    }
    // Every kind appears somewhere in the bundled replays.
    expect(Object.keys(totals).sort()).toEqual([
      "aerial-landing",
      "combo",
      "combo-gap",
      "edge-guard",
      "hit-di",
      "ledge-trap",
      "neutral-hit",
      "stock-loss",
    ]);
  }, 120_000);
});
