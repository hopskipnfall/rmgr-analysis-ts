# `@hopskipnfall/rmgr-analysis`

Game analysis for Smash 64 replays. It takes a `Replay` from `@hopskipnfall/rmgr` and works out
what happened in the match. It has no drawing, colours, display text or storage.

It was built for [rmgr-viewer](https://github.com/hopskipnfall/rmgr-viewer). It imports nothing but
itself and the replay parser, and the linter keeps it that way.

> This is an unofficial, fan-made project and is not affiliated with, endorsed by, or sponsored by
> Nintendo. "Super Smash Bros." and other referenced trademarks are the property of their respective
> owners.

> **Early version.** Names and results can still change between releases.

## Install

Not on npm yet. For now, clone this repository, then:

```bash
npm install
npm run build
```

## Calling it

```ts
import { analyzeMatch, readReplay } from "@hopskipnfall/rmgr-analysis";

const replay = await readReplay(bytes); // parses the .rmgr file
const { supported, events, timeline, stats, desync } = analyzeMatch(replay);
```

Use `readReplay` rather than the parser's `parseReplay`: it counts combos the way Smash Remix does
for every game.

The result is plain data that survives `JSON.stringify` unchanged.

- `supported` says, for each part, whether it applies to this match. If not, it gives a reason:
  `"not-1v1"`, `"stage"`, `"fighter"`, `"game"`, `"settings"` or `"too-short"`. A part that does not apply is left
  out of the result.
- `events` is one list of everything that happened, sorted by `startFrameIndex`.
- `timeline` divides the match into stretches of neutral and of one player's advantage.
- `stats` holds each port's counters for the game.
- `desync` says whether the replay seems to have drifted from the game as it was played (see
  below).

- `analysisVersion` goes up whenever the same replay would give different results. Save it with
  the results to know when they are out of date.

The individual detectors (`computeNeutralHitEvents`, `computeKillCombos` and so on) are exported
too.

## Events

Every event has `kind`, `startFrameIndex`, `endFrameIndex` (both are indices into `replay.frames`,
both inclusive) and the ports involved, named by role. Ids such as `"bair"` or `"whiff-punish"`
are not display text; the caller words them.

Each set of ids has named constants, so code need not spell the strings out. The values are the
plain strings, so results read back from JSON compare the same way.

```ts
import {
  NeutralOpeningReason,
  PlayEventKind,
} from "@hopskipnfall/rmgr-analysis";

const missedZCancels = events.filter(
  (e) =>
    e.kind === PlayEventKind.NeutralHit &&
    e.reason === NeutralOpeningReason.MissedZCancel,
);
```

### neutral-hit

An opening out of neutral, and how the exchange went.

```json
{
  "kind": "neutral-hit",
  "startFrameIndex": 397,
  "endFrameIndex": 639,
  "attackerPort": 0,
  "victimPort": 1,
  "hitType": "attack",
  "reason": "whiff-punish",
  "attackerMove": "bair",
  "attackerStartDamage": 0,
  "victimStartDamage": 0,
  "totalDamageDealt": 59,
  "outcome": "reset"
}
```

It also carries the rest of what is known about the opening; see `NeutralHitEvent`.

### combo

A true combo: the combo meter never reset. Single hits are included, so filter on `hitCount` or
`attackCount` as needed. A combo that killed ends at the death; `comboEndFrameIndex` is the last
comboed frame.

```json
{
  "kind": "combo",
  "startFrameIndex": 397,
  "endFrameIndex": 439,
  "comboEndFrameIndex": 439,
  "attackerPort": 0,
  "victimPort": 1,
  "hitCount": 2,
  "attackCount": 1,
  "startDamage": 0,
  "endDamage": 20,
  "damageDealt": 20,
  "killed": false
}
```

### edge-guard

One fighter off the stage trying to get back while the other tries to stop them. The edge guard and
the recovery are the same event seen from two sides, so it appears once: `recoveringPort` recovers,
`edgeGuardingPort` guards. `outcome` is from the recovering player's side.

```json
{
  "kind": "edge-guard",
  "startFrameIndex": 1035,
  "endFrameIndex": 1212,
  "recoveringPort": 1,
  "edgeGuardingPort": 0,
  "outcome": "recovery-failure",
  "category": "contestable",
  "entryVerdict": "dead-if-ledge-occupied",
  "jumpVerdict": "dead-if-ledge-occupied",
  "damageDealt": 0,
  "edgeGuarderHeldLedge": true,
  "edgeGuarderWasHit": false,
  "missedLedgeHog": false,
  "accidentalSave": false
}
```

`entryVerdict` and `jumpVerdict` say whether the stage or ledge could still be reached, at the
start and after a jump: `"reaches-stage"`, `"dead-if-ledge-occupied"` or `"dead"`. They are absent
when not computed.

### ledge-trap

One fighter on the ledge getting up while the other tries to keep them there. `outcome` is from the
ledge player's side: `"getup-success"`, `"getup-failure"` or `"unresolved"`.

```json
{
  "kind": "ledge-trap",
  "startFrameIndex": 1911,
  "endFrameIndex": 2071,
  "ledgePort": 0,
  "trapPort": 1,
  "outcome": "getup-success",
  "damageAtEntry": 65,
  "isUnder100": true
}
```

### stock-loss

```json
{
  "kind": "stock-loss",
  "startFrameIndex": 1212,
  "endFrameIndex": 1212,
  "port": 1,
  "opponentPort": 0
}
```

### combo-gap

A window in which the victim could have acted: between two combos (`source: "combo"`), or after a
roll before getting hit (`source: "roll"`).

```json
{
  "kind": "combo-gap",
  "startFrameIndex": 440,
  "endFrameIndex": 442,
  "attackerPort": 0,
  "victimPort": 1,
  "source": "combo",
  "actionableFrameIndices": [440, 441, 442],
  "actionableFrameCount": 3,
  "anchorWorldX": -290.9,
  "anchorWorldY": 104.3,
  "anchorFacingRight": true
}
```

### aerial-landing

A landing in the middle of an aerial.

```json
{
  "kind": "aerial-landing",
  "startFrameIndex": 512,
  "endFrameIndex": 527,
  "port": 0,
  "move": "bair",
  "outcome": "missed",
  "lagFrames": 16,
  "countsForZCancelRate": true
}
```

| `outcome`          | Meaning                                                                  | In the rate |
| ------------------ | ------------------------------------------------------------------------ | ----------- |
| `"z-cancelled"`    | The aerial had landing lag at that moment and the player skipped it      | Yes         |
| `"missed"`         | They were stuck in the aerial's landing animation, even if hit out of it | Yes         |
| `"edge-cancelled"` | The animation began, but they slid off the edge out of it                | No          |
| `"no-lag"`         | The aerial had no landing lag at that moment, so nothing to cancel       | No          |

When an aerial has landing lag comes from the game's own move data: Pikachu's up air never does,
and most others only do while the attack is out. Jigglypuff's down air never counts for the rate,
since players leave it uncancelled on purpose for its landing hit. The rate is
`zCancelSuccesses / zCancelAttempts` in `stats`.

## Timeline

```json
[
  { "startFrameIndex": 0, "endFrameIndex": 396, "advantagePort": null },
  { "startFrameIndex": 397, "endFrameIndex": 639, "advantagePort": 0 }
]
```

`advantagePort` is whoever is on the winning side of an opening, an edge guard or a ledge trap, or
`null` in neutral. Where those overlap, the opening decides, then the edge guard.

## Desync check

A replay converted from a Project64k recording can drift from the original match partway through,
and then no longer shows what happened. A heuristic looks for the signs of that: the fighters stop
trading hits, die at low percent or with nobody to cause it, and so on.

```json
{
  "verdict": "desync",
  "regionStart": 4210,
  "firstFire": 4210,
  "signals": ["low_damage_death", "long_quiet_end"],
  "frameCount": 9000
}
```

`verdict` is `"good"` or `"desync"`. The suspect stretch runs from `regionStart` to the end. It is
a warning, not proof. The constants in `desyncHeuristic.ts` come from a frozen, scored version and
are not to be tuned here.

## How a match ends

A recording stops the moment the last stock is lost, before the stock count shows it. The match
result says who lost it. That settles everything still going on: the stock gets its `stock-loss`
event on the last frame, a combo that took it is a kill, and an edge guard or ledge trap goes to
the player who survived.

If the match ended some other way in the middle of an edge guard or ledge trap, such as on time,
its `outcome` is `"unresolved"` and `stats` leaves it out.

## What is supported

| Part                                   | Needs                                                    |
| -------------------------------------- | -------------------------------------------------------- |
| Combos, combo gaps, stock losses       | 1v1                                                      |
| Neutral hits, edge guards, ledge traps | 1v1 on a stage with Dream Land's ground                  |
| Reachability verdicts                  | The above, and the recovering fighter is one of the 12   |
| Aerial landings and Z-cancels          | 1v1, one of the 12 fighters, Z-cancelling left to timing |
| Timeline                               | Same as neutral hits                                     |
| `stats`                                | 1v1; the counters that need the stage are left out       |
| `desync`                               | Smash 64 (not Remix or 19XX), 1v1, at least 30 seconds   |

"Dream Land's ground" means Dream Land, the stages with the same collision and blast zone, and the
flat stages with the same ground, ledges and blast zone. Verdicts and move names cover the original
12 fighters (US and Japanese versions). Aerial landings leave out the Japanese Link and Kirby, whose
aerial timings differ and are not confirmed yet.

Edge-guard and recovery counters leave out situations that were hopeless from the start; the event
list includes them, with `category: "hopeless"`.

## Adding a stage or a fighter

A stage: `stageData.ts` holds every stage's collision and blast zone, generated from the game by
rmgr-viewer's `scripts/extractStageGeometry.ts`. `stageGeometry.ts` decides which of them count as Dream Land
(`hasDreamLandLayout`, `hasDreamLandGround`). A stage of a different shape also needs its own
danger zone (`edgeGuard.ts`), opening zones (`neutralHits.ts`) and recovery physics
(`recoveryHeuristics.ts`).

A fighter: add their recovery physics to `recoveryHeuristics.ts` and to `SUPPORTED_CHARACTERS`,
their size to `characterSizes.ts`, their ledge reach to `ledgeGrabRange.ts`, their moves to
`neutralMoves.ts`, and their aerials' landing lag to `aerialLandings.ts`.

## Tests

`npm test` runs them, partly on the sample replays in `fixtures/replays`.

## License

Apache-2.0. See [LICENSE](LICENSE).
