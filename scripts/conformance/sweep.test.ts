/** Runs the detectors over the fixtures, for the recorder. It asserts nothing itself. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { getSeatedPorts, parseReplay, type Replay } from "@hopskipnfall/rmgr";
import { describe, it } from "vitest";
import { analyzeMatch } from "../../src/playByPlay.js";
import {
  classify as recordedClassify,
  startClassifyProfiling,
  stopClassifyProfiling,
} from "../../src/recoveryHeuristics.js";
import { SUPPORTED_CHARACTERS } from "../../src/recoveryHeuristics.js";
import { fixtureName, fixturePaths, OUT, recorded } from "./record.js";

/** Not detectors, or in `analyses/` already. */
const SKIP = new Set([
  "analyzeMatch",
  "improveComboMeter",
  "correctReplay",
  "readReplay",
]);

const load = async (path: string): Promise<Replay> =>
  parseReplay(new Uint8Array(readFileSync(path)));

describe("sweep", () => {
  it("whole analyses", async () => {
    mkdirSync(join(OUT, "analyses"), { recursive: true });
    for (const path of fixturePaths()) {
      const text = JSON.stringify(analyzeMatch(await load(path)));
      writeFileSync(
        join(OUT, "analyses", `${fixtureName(path)}.json.gz`),
        gzipSync(text),
      );
    }
  });

  it("detectors", async () => {
    const paths = fixturePaths().filter(
      (_, i, all) => i % 5 === 0 || i === all.length - 1,
    );
    const modules = import.meta.glob<Record<string, unknown>>(
      [
        "../../src/*.ts",
        "!../../src/*.test.ts",
        "!../../src/{index,detectors,drawing,recovery}.ts",
      ],
      { eager: true },
    );
    for (const path of paths) {
      const replay = await load(path);
      const ports = getSeatedPorts(replay);
      for (const [file, exports] of Object.entries(modules)) {
        const module = /(\w+)\.ts$/.exec(file)![1]!;
        const source = readFileSync(
          join(import.meta.dirname, "../../src", `${module}.ts`),
          "utf8",
        );
        for (const [name, value] of Object.entries(exports)) {
          if (typeof value !== "function" || SKIP.has(name)) continue;
          const perReplay = new RegExp(`export const ${name} = perReplay`).test(
            source,
          );
          const params = new RegExp(
            `export function ${name}\\(\\s*\\w+: Replay,?\\s*(port: PortIndex)?,?\\s*(?:\\w+(?:\\?:| = |: [^,)]+ = )[^)]*)?\\)`,
          ).exec(source);
          if (!perReplay && !params) continue;
          const fn = recorded(module, name, value) as (
            ...args: unknown[]
          ) => unknown;
          if (params?.[1]) for (const port of ports) fn(replay, port);
          else fn(replay);
        }
      }
    }
  });

  it("reachability", async () => {
    startClassifyProfiling();
    for (const path of fixturePaths()) analyzeMatch(await load(path));
    const calls = stopClassifyProfiling();
    let seed = 1;
    const random = (min: number, max: number) => {
      seed = (Math.imul(seed, 1103515245) + 12345) & 0x7fffffff;
      return min + (seed / 0x7fffffff) * (max - min);
    };
    const perCharacter = new Map<number, number>();
    for (const c of calls) {
      const n = perCharacter.get(c.characterId) ?? 0;
      perCharacter.set(c.characterId, n + 1);
      if (n % 5 !== 0) continue;
      recordedClassify(
        c.characterId,
        c.x,
        c.y,
        c.vx,
        c.vy,
        c.jumpsRemaining,
        c.actionStateId,
        c.facingDirection,
      );
    }
    for (const id of SUPPORTED_CHARACTERS) {
      for (let i = 0; i < 160; i++) {
        const side = random(-1, 1) < 0 ? -1 : 1;
        // Fall, or helpless from a special.
        recordedClassify(
          id,
          Math.fround(side * random(2000, 7500)),
          Math.fround(random(-2800, 2500)),
          Math.fround(random(-60, 60)),
          Math.fround(random(-70, 60)),
          i % 3 === 0 ? 1 : 0,
          0x1a,
          random(-1, 1) < 0 ? -1 : 1,
          i % 4 !== 0,
        );
      }
    }
  });
});
