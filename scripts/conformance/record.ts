/**
 * Records calls to the library, as plain JSON, for ports to other languages to reproduce.
 * `vitest.config.ts` beside this file puts `recorded` around everything the tests import.
 */
import { createHash } from "node:crypto";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { parseReplay } from "@hopskipnfall/rmgr";
import { assignItemHolders } from "../../src/itemHolders.js";

const ROOT = join(import.meta.dirname, "../..");
export const OUT = process.env.CONFORMANCE_OUT ?? join(ROOT, "conformance");
const FIXTURE_DIRS = ["fixtures/replays", "fixtures/vanilla"];

const hash = (text: string) =>
  createHash("sha256").update(text).digest("hex").slice(0, 16);

/** JSON, with a spelling for the values it has none for. Throws on functions. */
export function encode(value: unknown): string | undefined {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (typeof v === "function") throw new Error("not recordable");
    if (v instanceof Map) return { $map: [...v] };
    if (v instanceof Set) return { $set: [...v] };
    if (ArrayBuffer.isView(v)) return { $bytes: true };
    if (typeof v === "bigint") return { $bigint: String(v) };
    if (typeof v === "number" && !Number.isFinite(v))
      return { $num: String(v) };
    return v;
  });
}

export function fixturePaths(): string[] {
  return FIXTURE_DIRS.flatMap((dir) =>
    readdirSync(join(ROOT, dir))
      .sort()
      .map((name) => join(ROOT, dir, name)),
  );
}

export const fixtureName = (path: string) =>
  path.slice(path.lastIndexOf("/") + 1).replace(/\.rmgr$/, "");

const fixtureByHash = new Map<string, string>();
const encodedReplays = new WeakMap<object, string>();
for (const path of fixturePaths()) {
  const replay = await parseReplay(new Uint8Array(readFileSync(path)));
  // Ports assign item holders themselves, so either form stands for the file.
  for (const form of [replay, assignItemHolders(replay)]) {
    fixtureByHash.set(hash(encode(form)!), fixtureName(path));
  }
}

/** Per function and test file. Some helpers are called in search loops. */
const MAX_CASES = 1000;
const MAX_RECORDED_CALLS = 20_000;
/** Whole converted replays, mostly. */
const MAX_RESULT_LENGTH = 1_000_000;

/** The library remembers which replays it converted, which a port need not. */
const converted = new WeakSet<object>();
const calls = new Map<string, number>();
const replays = new Map<string, string>();
const cases = new Map<string, Set<string>>();

const isReplay = (v: unknown): v is object =>
  typeof v === "object" && v !== null && "frames" in v && "matchSettings" in v;

function encodeArg(arg: unknown): string {
  if (!isReplay(arg)) return encode(arg) ?? "null";
  // Tests may change a replay between calls, so only the big, untouched ones are remembered.
  const known = encodedReplays.get(arg);
  if (known) return known;
  const text = encode(arg)!;
  const key = hash(text);
  const fixture = fixtureByHash.get(key);
  if (fixture) {
    const ref = JSON.stringify({ $fixture: fixture });
    encodedReplays.set(arg, ref);
    return ref;
  }
  replays.set(key, text);
  return JSON.stringify({ $replay: key });
}

export function recorded<T>(module: string, name: string, value: T): T {
  if (typeof value !== "function") return value;
  const fn = value as unknown as (...args: unknown[]) => unknown;
  return ((...args: unknown[]) => {
    const count = (calls.get(name) ?? 0) + 1;
    calls.set(name, count);
    if (count > MAX_RECORDED_CALLS) return fn(...args);
    if (args.some((arg) => isReplay(arg) && converted.has(arg))) {
      return fn(...args);
    }
    let encodedArgs: string | undefined;
    try {
      encodedArgs = `[${args.map(encodeArg).join(",")}]`;
    } catch {
      // Not something JSON can hold.
    }
    const result = fn(...args);
    if (isReplay(result) && result !== args[0]) converted.add(result);
    if (encodedArgs && !(result instanceof Promise)) {
      try {
        const text = encode(result) ?? "null";
        if (text.length > MAX_RESULT_LENGTH) return result;
        const key = `"module":"${module}","fn":"${name}"`;
        const list = cases.get(key) ?? new Set();
        list.add(`{${key},"args":${encodedArgs},"result":${text}}`);
        cases.set(key, list);
      } catch {
        // Same.
      }
    }
    return result;
  }) as unknown as T;
}

const tables: string[] = [];

/**
 * Records `call` for every row and number. Each row is `[row, [first, last, result], ...]`, with a
 * run of equal results in one entry, and those that are null or false left out.
 */
export function table(
  module: string,
  name: string,
  rows: readonly number[],
  numbers: number | readonly number[],
  call: (n: number, row: number) => unknown,
): void {
  const list =
    typeof numbers === "number" ? [...Array(numbers).keys()] : numbers;
  const encodedRows = rows.map((row) => {
    const runs: { first: number; last: number; text: string }[] = [];
    list.forEach((n, i) => {
      const text = encode(call(n, row)) ?? "null";
      const run = runs.at(-1);
      if (run?.text === text && run.last === list[i - 1]) run.last = n;
      else if (text !== "null" && text !== "false")
        runs.push({ first: n, last: n, text });
    });
    return `[${[row, ...runs.map((r) => `[${r.first},${r.last},${r.text}]`)].join(",")}]`;
  });
  tables.push(
    `{"module":"${module}","table":"${name}","numbers":${JSON.stringify(numbers)},"rows":[${encodedRows.join(",")}]}`,
  );
}

/** Writes what this test file recorded: one JSON value per line. */
export function flush(source: string): void {
  if (cases.size + tables.length === 0) return;
  const dir = join(OUT, "parts");
  mkdirSync(dir, { recursive: true });
  // A sample that does not depend on the order of calls.
  const kept = [...cases.values()].flatMap((list) =>
    [...list].sort((a, b) => (hash(a) < hash(b) ? -1 : 1)).slice(0, MAX_CASES),
  );
  const used = [...replays].filter(([key]) =>
    kept.some((text) => text.includes(`"$replay":"${key}"`)),
  );
  const lines = [
    ...used.map(([key, text]) => `{"replay":"${key}","value":${text}}`),
    ...kept,
    ...tables,
  ];
  writeFileSync(join(dir, `${source}.jsonl.gz`), gzipSync(lines.join("\n")));
}
