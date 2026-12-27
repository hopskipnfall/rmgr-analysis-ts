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

```bash
npm install @hopskipnfall/rmgr-analysis @hopskipnfall/rmgr
```

## Calling it

```ts
import { analyzeMatch, readReplay } from "@hopskipnfall/rmgr-analysis";

const replay = await readReplay(bytes); // parses the .rmgr file
const { match, supported, events, attacks, timeline, stats, desync } =
  analyzeMatch(replay);
```

A replay from the parser's own `parseReplay` gives the same results. Smash Remix counts combos
through grabs and tech chases and the original game does not, so the library recounts them the
Remix way for every game. `readReplay` also puts that count in the frames, for showing a combo
meter.

Replays from before `smash64` `familyVersion` 7 do not say who holds Link's bomb, and record a held
one at an offset from the hand, not at a place on the stage. The library works out the holder and
sets `holderPort`, so draw held items with `getHeldItemPlacement`. `readReplay` does this; after
`parseReplay`, call `assignItemHolders` before drawing.

The library is meant to make every decision about the game, so that apps need not. If an app has to
know what an action state means or where the stage ends to get an answer, that answer belongs here.

The result is plain data that survives `JSON.stringify` unchanged.

- `match` says who played, as whom, where, by which rules, and who won.
- `supported` says, for each part, whether it applies to this match. If not, it gives a reason:
  `"not-1v1"`, `"stage"`, `"fighter"`, `"game"`, `"settings"`, `"input"` or `"too-short"`. A part that does not apply is left
  out of the result.
- `events` is one list of everything that happened, sorted by `startFrameIndex`.
- `attacks` is every attack thrown, with what came of it and what it was used for.
- `timeline` divides the match into stretches of neutral and of one player's advantage.
- `stats` holds each port's counters for the game.
- `desync` says whether the replay seems to have drifted from the game as it was played (see
  below).

- `analysisVersion` goes up whenever the same replay would give different results. Save it with
  the results to know when they are out of date.

### Only some parts

The whole analysis takes about three times as long as reading the file. Ask for less if less will do:

```ts
analyzeMatch(replay, { parts: [] }); // only `match` and `supported`: almost free
analyzeMatch(replay, {
  parts: [AnalysisPart.Combos, AnalysisPart.StockLosses],
});
```

The parts are `neutral-hits`, `combos`, `combo-gaps`, `edge-guards`, `ledge-traps`, `stock-losses`,
`aerial-landings`, `hit-di`, `attacks`, `timeline`, `stats` and `desync`. The result's own `parts`
lists what was asked for, which tells "not asked for" from "not supported". A part is the same
whether asked for alone or with others, except that a stock loss names its `finisher` only if
`attacks` is asked for too.

### Other entry points

| Import                                  | For                                                     |
| --------------------------------------- | ------------------------------------------------------- |
| `@hopskipnfall/rmgr-analysis`           | Matches, many matches, positions and stages             |
| `@hopskipnfall/rmgr-analysis/detectors` | Running one detector by itself                          |
| `@hopskipnfall/rmgr-analysis/drawing`   | Shapes, sizes and boundaries for apps that draw replays |
| `@hopskipnfall/rmgr-analysis/recovery`  | The reachability model on its own, for testing it       |

## Many matches

```ts
import { combineStats, computeRates } from "@hopskipnfall/rmgr-analysis";

const games = analyses.map((a) => ({ ...a, port: portToFollow(a.match) }));
const rates = computeRates(combineStats(games));
rates.recoveryPct; // 0-100, or null if there was nothing to count
```

The app decides which matches to include and which player to follow in each. `combineStats` adds up
the counts, leaving out what does not apply: matches that are not 1v1 (`skippedGames`), stages
without neutral analysis, uneven stock starts in wins and losses. `mergeStats` adds two results
together, so totals can be kept per batch. Combine only results with the same `analysisVersion`.

## Positions and stages

```ts
isInRecoveryPosition(state, stageId); // outside the boundaries an edge guard is judged by
isRecovering(replay, port, frameIndex); // actually trying to get back
getStagePosition(replay, port, frameIndex); // both, with the surface, ledge and blast zone
```

The first is about place alone. A player who jumps out to edge guard is in a recovery position but is
not recovering: that takes having been hit there, being helpless, or having dropped too deep. Both
are `undefined` where the boundaries are not defined, which means "unknown", not "no".

`getSurfaces`, `getLedges`, `surfaceBelow`, `distanceToLedge` and `distanceToBlastZone` work on any
stage with data. They know fixed ground only: anything that moves is left out, and a stage where
all of it moves gives `undefined`.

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

An `outcome` of `"ko"` means a stock was lost. `winnerPort` is the survivor, and `convertedToKill`
is true only if that is the attacker.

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
  "startX": 3120.5,
  "startY": -240.25,
  "jumpsRemaining": 1,
  "recoveringDamage": 64,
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
  "opponentPort": 0,
  "damagePercent": 87,
  "deathDirection": "left",
  "finisher": { "move": "bair", "startFrameIndex": 1101, "finish": "kill" }
}
```

`deathDirection` is absent if the recording stops before showing the death. `finisher` is absent if
no attack earned the stock.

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

## Attacks

`attacks` has one entry for every attack either player threw, whiffs included, so any distribution
of moves can be counted from it.

```json
{
  "port": 0,
  "opponentPort": 1,
  "move": "bair",
  "startFrameIndex": 397,
  "endFrameIndex": 421,
  "airborne": true,
  "distance": 612,
  "advantagePort": null,
  "result": "hit",
  "hitCount": 1,
  "firstHitFrameIndex": 407,
  "damageDealt": 16,
  "opponentDamage": 84,
  "roles": ["neutral", "finisher"],
  "comboPosition": 1,
  "finish": "kill"
}
```

`distance` (world units) and `advantagePort` are from the moment it began. `result` is `"hit"`,
`"shielded"` or `"whiff"`; an attack that was interrupted before it touched anything is a whiff.
`roles` says what it was used for. An attack can have more than one role, or none:

| Role         | Meaning                                                                           |
| ------------ | --------------------------------------------------------------------------------- |
| `"neutral"`  | Thrown while nobody had the advantage and the opponent was in play                |
| `"combo"`    | Hit an opponent who was already being comboed, and was not the finisher           |
| `"finisher"` | Killed outright, or left the opponent unable to get back even with the ledge free |

`finish` tells the two kinds of finisher apart: `"kill"` or `"no-return"`. A death the opponent
could have avoided, such as to a ledge hog, has no finisher.

`stats[port].attacks` counts each player's moves by role, with `other` for attacks that have none:
missed edge guards, attacks thrown while losing, and so on. `attackDistribution` does the same for
any list of attacks, such as those from many matches.

Some things to know:

- Throws are attacks of their own, apart from the grab. A jab string is one attack.
- Charging a shot or a punch, PSI Magnet and catching the boomerang are not attacks.
- `"no-return"` needs a recovery verdict of `"dead"`, so it is missing on other stages and for other
  fighters.
- The specials of fighters only Smash Remix has are not included.

### hit-di

A damaging hit and what the victim's stick did during its hitlag. Hits whose input was not recorded,
such as a CPU's, are left out.

```json
{
  "kind": "hit-di",
  "startFrameIndex": 397,
  "endFrameIndex": 404,
  "attackerPort": 0,
  "victimPort": 1,
  "damageDealt": 9,
  "startDamage": 0,
  "endDamage": 9,
  "hitlagFrames": 8,
  "isElectric": false,
  "inputCount": 1,
  "activationFrameIndices": [400],
  "displacementX": -168,
  "displacementY": 0,
  "direction": "left",
  "directionFromAttacker": "away"
}
```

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

`verdict` is `"good"` when there are no signs, `"possible"` when there is one and `"desync"` when
there are two or more (`unprovoked_death` and `double_death` together count as one). One sign alone
is usually just odd play, such as a missed edge guard. The suspect stretch runs from `regionStart`
to the end. It is a warning, not proof. The constants in `desyncHeuristic.ts` come from a frozen,
scored version and are not to be tuned here.

## How a match ends

A recording stops the moment the last stock is lost, before the stock count shows it. The match
result says who lost it. That settles everything still going on: the stock gets its `stock-loss`
event on the last frame, a combo that took it is a kill, and a ledge trap goes to the player who
survived. An edge guard is a failed recovery if the recovering player lost. If the edge guarder
lost, it is a successful recovery only if the recovering player had already landed.

Otherwise an edge guard or ledge trap the match ended in the middle of, such as on time, has the
`outcome` `"unresolved"`, and `stats` leaves it out.

## What is supported

| Part                                   | Needs                                                    |
| -------------------------------------- | -------------------------------------------------------- |
| Combos, combo gaps, stock losses       | 1v1                                                      |
| Neutral hits, edge guards, ledge traps | 1v1 on a stage with Dream Land's ground                  |
| Reachability verdicts                  | The above, and the recovering fighter is one of the 12   |
| Aerial landings and Z-cancels          | 1v1, one of the 12 fighters, Z-cancelling left to timing |
| DI                                     | 1v1, and the input of the player who was hit             |
| Attacks                                | 1v1; `"neutral"` and `advantagePort` need the stage too  |
| Timeline                               | Same as neutral hits                                     |
| `stats`                                | 1v1; the counters that need the stage are left out       |
| `desync`                               | Smash 64 (not Remix or 19XX), 1v1, at least 30 seconds   |

"Dream Land's ground" means Dream Land, the stages with the same collision and blast zone, and the
flat stages with the same ground, ledges and blast zone. Verdicts and move names cover the original
12 fighters (US and Japanese versions).

Edge-guard and recovery counters leave out situations that were hopeless from the start; the event
list includes them, with `category: "hopeless"`.

## Adding a stage or a fighter

A stage: `stageData.ts` holds every stage's collision and blast zone, generated from the game by
`scripts/extractStageGeometry.ts`. `stageGeometry.ts` decides which of them count as Dream Land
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
