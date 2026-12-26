/** Records the lookup functions as whole tables, and per-frame helpers on sampled frames. */
import { readFileSync } from "node:fs";
import { getSeatedPorts, GoodName, parseReplay } from "@hopskipnfall/rmgr";
import { it } from "vitest";
import * as actionStates from "../../src/actionStates.js";
import * as attacks from "../../src/attacks.js";
import * as specials from "../../src/characterSpecials.js";
import * as heldItems from "../../src/heldItems.js";
import { assignItemHolders } from "../../src/itemHolders.js";
import { computeLedgeGrabCandidates } from "../../src/ledgeGrab.js";
import * as moves from "../../src/neutralMoves.js";
import { fixtureName, fixturePaths, table } from "./record.js";

const STATES = 0x140;
/** -1 stands for no character given. */
const CHARACTERS = [-1, ...Array(0x60).keys()];

function byState(
  module: string,
  name: string,
  call: (state: number, character: number) => unknown,
) {
  table(module, name, CHARACTERS, STATES, call);
}
const id = (c: number) => (c < 0 ? undefined : c);

it("actionStates", () => {
  for (const [name, fn] of Object.entries(actionStates)) {
    if (typeof fn !== "function") continue;
    const f = fn as unknown as (...args: unknown[]) => unknown;
    if (name === "isYoshiShieldInvincibleState") {
      byState("actionStates", name, (s, c) =>
        [0, 1, 2, 3, 5, 8, 20].map((afc) => f(id(c), s, afc)),
      );
    } else if (name === "getDeathDirection") {
      table("actionStates", name, [-100, 0, 100], STATES, (s, x) => f(s, x));
    } else if (name === "isJumpActionState") {
      byState("actionStates", name, (s, c) => f(s, id(c)));
    } else table("actionStates", name, [-1], STATES, (s) => f(s));
  }
});

it("characterSpecials", () => {
  for (const [name, fn] of Object.entries(specials)) {
    if (typeof fn !== "function" || name === "getFoxFlightAngle") continue;
    const f = fn as unknown as (...args: unknown[]) => unknown;
    if (name.startsWith("is"))
      table("characterSpecials", name, [-1], 0x100, (c) => f(c));
    else byState("characterSpecials", name, (s, c) => f(c, s));
  }
});

it("attacks", () => {
  byState("attacks", "getAttackInfo", (s, c) =>
    attacks.getAttackInfo(s, id(c)),
  );
  byState("attacks", "canAngleAttack", (s, c) => {
    const info = attacks.getAttackInfo(s, id(c));
    return info && c >= 0 ? attacks.canAngleAttack(c, info) : null;
  });
});

it("neutralMoves", () => {
  for (const goodName of [
    GoodName.SmashRemix2_0_1,
    GoodName.SuperSmashBros_U,
  ]) {
    const suffix = goodName === GoodName.SmashRemix2_0_1 ? "remix" : "vanilla";
    byState("neutralMoves", `classifyActionStateToMove:${suffix}`, (s, c) =>
      moves.classifyActionStateToMove(s, id(c), goodName),
    );
    byState("neutralMoves", `getMoveFirstActiveAfc:${suffix}`, (s, c) => {
      const move = moves.classifyActionStateToMove(s, id(c), goodName);
      return move && moves.getMoveFirstActiveAfc(move, id(c), s, goodName);
    });
  }
  table("neutralMoves", "missedZCancelAerialMove", [-1], STATES, (s) =>
    moves.missedZCancelAerialMove(s),
  );
  table("neutralMoves", "isMissedZCancelState", [-1], STATES, (s) =>
    moves.isMissedZCancelState(s),
  );
  table("heldItems", "isItemHiddenAction", [-1], STATES, (s) =>
    heldItems.isItemHiddenAction(s),
  );
});

it("frames", async () => {
  for (const [i, path] of fixturePaths().entries()) {
    if (i % 4 !== 0 && i !== 23) continue;
    const replay = await parseReplay(new Uint8Array(readFileSync(path)));
    const fixture = fixtureName(path);
    const ports = getSeatedPorts(replay);
    const goodName = replay.header.goodName;
    const every = (step: number) =>
      [...replay.frames.keys()].filter((n) => n % step === 0);
    const sample = (
      module: string,
      fn: string,
      frames: number[],
      call: (frame: number) => unknown,
    ) => table(module, `${fn}@${fixture}`, [-1], frames, call);
    sample("ledgeGrab", "computeLedgeGrabCandidates", every(20), (n) =>
      computeLedgeGrabCandidates(replay, n, replay.matchSettings?.stageId),
    );
    const withItems = every(1)
      .filter((n) => replay.frames[n]!.items?.length)
      .filter((_, k) => k % 25 === 0);
    for (const fn of [
      "getHeldItemPlacement",
      "getItemWorldPosition",
    ] as const) {
      sample("heldItems", fn, withItems, (n) =>
        replay.frames[n]!.items!.map((item) =>
          heldItems[fn](item, replay.frames[n], goodName),
        ),
      );
    }
    for (const port of ports) {
      const state = (n: number) => replay.frames[n]!.ports[port]?.state;
      sample(
        "characterSpecials",
        `getFoxFlightAngle:${port}`,
        every(1).filter((n) =>
          actionStates.isFireFoxFlightState(state(n)?.actionStateId ?? 0),
        ),
        (n) => specials.getFoxFlightAngle(replay, n, port, state(n)),
      );
      for (const other of ports) {
        if (other === port) continue;
        const hits = every(1).filter(
          (n) =>
            n > 0 &&
            (state(n)?.damagePercent ?? 0) > (state(n - 1)?.damagePercent ?? 0),
        );
        for (const type of ["attack", "grab"] as const) {
          sample(
            "neutralMoves",
            `attributeOpeningMove:${other}:${port}:${type}`,
            hits,
            (n) => moves.attributeOpeningMove(replay, n, other, port, type),
          );
        }
      }
    }
  }
});

it("item holders", async () => {
  for (const path of fixturePaths()) {
    const replay = await parseReplay(new Uint8Array(readFileSync(path)));
    const assigned = assignItemHolders(replay);
    if (assigned === replay) continue;
    table(
      "itemHolders",
      `assignItemHolders@${fixtureName(path)}`,
      [-1],
      replay.frames.length,
      (n) => assigned.frames[n]!.items?.map((item) => item.holderPort ?? null),
    );
  }
});
