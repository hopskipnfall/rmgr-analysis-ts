import { ActionStateId, GoodName, type Replay } from "@hopskipnfall/rmgr";
import { describe, expect, it } from "vitest";
import {
  attackDistribution,
  computeAttacks,
  type Attack,
} from "./attackLog.js";
import { DREAM_LAND_STAGE_ID } from "./stageGeometry.js";

const FOX = 0x01;
const SAMUS = 0x03;
const FALCON = 0x07;
const PIKACHU = 0x09;
const {
  Idle,
  Bair,
  Fair,
  Grab,
  GrabWait,
  ThrowB,
  CaptureWait,
  ShieldStun,
  DamageAir1,
  DeadD,
  Tumble,
} = ActionStateId;

interface Fighter {
  readonly action?: number;
  readonly x?: number;
  readonly y?: number;
  readonly grounded?: boolean;
  readonly hitstun?: number;
  readonly damage?: number;
  readonly combo?: number;
  readonly jumps?: number;
}
type Step = readonly [frames: number, attacker: Fighter, victim: Fighter];

function log(
  steps: readonly Step[],
  {
    characters = [PIKACHU, FOX],
    stageId = DREAM_LAND_STAGE_ID as number,
    lostLastStock = false,
  } = {},
) {
  const script = steps.flatMap(([frames, a, b]) =>
    Array.from({ length: frames }, () => [a, b] as const),
  );
  const counters = [0, 0];
  const last = [-1, -1];
  const replay = {
    header: { goodName: GoodName.SuperSmashBros_U },
    matchStart: { slotType: ["human", "human", "empty", "empty"] },
    matchSettings: { stageId, characterId: [...characters, 0, 0] },
    frames: script.map((pair, frame) => ({
      frame,
      items: [],
      ports: Object.fromEntries(
        pair.map((f, port) => {
          const actionStateId = f.action ?? Idle;
          counters[port] =
            actionStateId === last[port] ? counters[port]! + 1 : 0;
          last[port] = actionStateId;
          return [
            port,
            {
              state: {
                frame,
                port,
                characterId: characters[port],
                actionStateId,
                actionFrameCounter: counters[port],
                positionX: f.x ?? port * 300,
                positionY: f.y ?? 0,
                velocityX: 0,
                velocityY: 0,
                facingDirection: 1,
                damagePercent: f.damage ?? 0,
                stocksRemaining: lostLastStock ? 0 : 3,
                jumpsRemaining: f.jumps ?? 1,
                grounded: f.grounded ?? true,
                hurtboxState: 0,
                hitstunCounter: f.hitstun ?? 0,
                comboHitCount: f.combo ?? 0,
                comboDamage: 0,
              },
            },
          ];
        }),
      ),
    })),
    matchResult: lostLastStock ? { placements: [0, -1, -1, -1] } : null,
  } as unknown as Replay;
  return computeAttacks(replay);
}

const stun = (combo: number, extra: Fighter = {}): Fighter => ({
  action: DamageAir1,
  hitstun: 10,
  grounded: false,
  combo,
  damage: combo * 10,
  ...extra,
});
const idle: Fighter = {};
const air = (action: number): Fighter => ({ action, grounded: false });
const roles = (attacks: readonly Attack[]) =>
  attacks.map((a) => [a.move, a.result, ...a.roles]);

describe("computeAttacks", () => {
  it("logs a whiff in neutral, with the distance", () => {
    expect(
      log([
        [10, idle, { x: 900 }],
        [20, air(Bair), { x: 900 }],
        [10, idle, { x: 900 }],
      ]),
    ).toEqual([
      {
        port: 0,
        opponentPort: 1,
        move: "bair",
        startFrameIndex: 10,
        endFrameIndex: 29,
        airborne: true,
        distance: 900,
        advantagePort: null,
        result: "whiff",
        hitCount: 0,
        damageDealt: 0,
        opponentDamage: 0,
        roles: ["neutral"],
      },
    ]);
  });

  it("logs an attack that hit a shield", () => {
    const attacks = log([
      [10, idle, idle],
      [5, air(Bair), idle],
      [10, air(Bair), { action: ShieldStun }],
      [10, idle, idle],
    ]);
    expect(roles(attacks)).toEqual([["bair", "shielded", "neutral"]]);
  });

  it("tells a combo's opener from the attacks that follow it", () => {
    const attacks = log([
      [10, idle, idle],
      [5, air(Fair), idle],
      [5, air(Fair), stun(1)],
      [5, air(Bair), stun(1)],
      [5, air(Bair), stun(2)],
      [90, idle, { damage: 20 }],
    ]);
    expect(roles(attacks)).toEqual([
      ["fair", "hit", "neutral"],
      ["bair", "hit", "combo"],
    ]);
    expect(attacks[1]).toMatchObject({
      comboPosition: 2,
      firstHitFrameIndex: 25,
      damageDealt: 10,
      opponentDamage: 10,
      advantagePort: 0,
    });
  });

  it("counts a hit that kills as the finisher, not as part of the combo", () => {
    const attacks = log([
      [10, idle, idle],
      [5, air(Fair), idle],
      [5, air(Fair), stun(1)],
      [5, air(Bair), stun(1)],
      [20, air(Bair), stun(2, { x: 6000 })],
      [10, idle, { action: DeadD, damage: 20 }],
    ]);
    expect(roles(attacks)).toEqual([
      ["fair", "hit", "neutral"],
      ["bair", "hit", "finisher"],
    ]);
    expect(attacks[1]?.finish).toBe("kill");
  });

  it("gives a single neutral hit that kills both roles", () => {
    const steps: Step[] = [
      [10, idle, idle],
      [5, air(Bair), idle],
      [20, air(Bair), stun(1, { x: 6000 })],
    ];
    const died: Step = [10, idle, { action: DeadD, damage: 10 }];
    const both = [["bair", "hit", "neutral", "finisher"]];
    expect(roles(log([...steps, died]))).toEqual(both);
    // The recording stops before the last death shows.
    expect(roles(log(steps, { lostLastStock: true }))).toEqual(both);
    expect(roles(log(steps))).toEqual([["bair", "hit", "neutral"]]);
  });

  const sentOffstage = (y: number): Step[] => [
    [10, idle, idle],
    [5, air(Bair), idle],
    [20, air(Bair), stun(1, { x: 5000, y })],
    [
      30,
      idle,
      { action: Tumble, x: 5000, y, grounded: false, damage: 10, jumps: 0 },
    ],
    [10, idle, { action: DeadD, damage: 10 }],
  ];

  it("counts a hit there is no way back from", () => {
    expect(log(sentOffstage(-3500))[0]).toMatchObject({
      roles: ["neutral", "finisher"],
      finish: "no-return",
    });
  });

  it("can tell that Captain Falcon has no way back", () => {
    const characters = [PIKACHU, FALCON];
    expect(log(sentOffstage(-3000), { characters })[0]?.finish).toBe(
      "no-return",
    );
  });

  it("does not credit a death the opponent could have avoided", () => {
    const [bair] = log(sentOffstage(1000));
    expect(bair?.roles).toEqual(["neutral"]);
    expect(bair).not.toHaveProperty("finish");
  });

  it("logs a throw apart from its grab", () => {
    const held = { action: CaptureWait };
    const attacks = log([
      [10, idle, idle],
      [6, { action: Grab }, idle],
      [20, { action: GrabWait }, held],
      [10, { action: ThrowB }, held],
      [20, { action: ThrowB }, stun(1, { x: 6000 })],
      [10, idle, { action: DeadD, damage: 10 }],
    ]);
    expect(roles(attacks)).toEqual([
      ["grab", "hit", "neutral"],
      ["bthrow", "hit", "finisher"],
    ]);
  });

  it("starts a new attack when the same move begins again", () => {
    const again: Step[] = [
      [10, air(Bair), idle],
      [1, idle, idle],
      [10, air(Bair), idle],
    ];
    expect(log(again)).toHaveLength(2);
  });

  it("does not count charging a shot as an attack", () => {
    const charge = 0x0df;
    const fire = 0x0e0;
    const characters = [SAMUS, FOX];
    expect(log([[60, { action: charge }, idle]], { characters })).toEqual([]);
    const fired: Step[] = [
      [60, { action: charge }, idle],
      [20, { action: fire }, idle],
    ];
    expect(roles(log(fired, { characters }))).toEqual([
      ["special-n", "whiff", "neutral"],
    ]);
  });

  it("does not count attacks while the opponent is dead as neutral", () => {
    const dead: Step[] = [[20, air(Bair), { action: DeadD }]];
    expect(roles(log(dead))).toEqual([["bair", "whiff"]]);
  });

  it("does not guess at neutral on stages without neutral analysis", () => {
    const [bair] = log([[20, air(Bair), idle]], { stageId: 0x00 });
    expect(bair?.roles).toEqual([]);
    expect(bair).not.toHaveProperty("advantagePort");
  });
});

describe("attackDistribution", () => {
  it("counts one player's attacks by role and move", () => {
    const attacks = log([
      [10, idle, idle],
      [5, air(Fair), idle],
      [5, air(Fair), stun(1)],
      [5, air(Bair), stun(1)],
      [20, air(Bair), stun(2, { x: 6000 })],
      [5, idle, { action: DeadD, damage: 20 }],
      [10, air(Bair), { action: DeadD, damage: 20 }],
    ]);
    expect(attackDistribution(attacks, 0)).toEqual({
      neutral: { fair: 1 },
      combo: {},
      finisher: { bair: 1 },
      other: { bair: 1 },
    });
    expect(attackDistribution(attacks, 1)).toEqual({
      neutral: {},
      combo: {},
      finisher: {},
      other: {},
    });
  });
});
