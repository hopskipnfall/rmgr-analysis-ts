/** Sorts what the test files recorded into one file per module: `cases/<module>.jsonl.gz`. */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";

const OUT =
  process.env.CONFORMANCE_OUT ?? join(import.meta.dirname, "../../conformance");
const replays = new Map<string, string>();
const modules = new Map<string, Set<string>>();
for (const file of readdirSync(join(OUT, "parts"))) {
  const text = gunzipSync(readFileSync(join(OUT, "parts", file))).toString();
  for (const recorded of text.split("\n")) {
    const line = recorded.replace(/"(nue|kusora|Kurabba)"/g, (_, name) =>
      name === "nue" ? '"Harold"' : '"George"',
    );
    const replay = /^\{"replay":"(\w+)"/.exec(line)?.[1];
    if (replay) replays.set(replay, line);
    const module = /^\{"module":"(\w+)"/.exec(line)?.[1];
    if (!module) continue;
    const lines = modules.get(module) ?? new Set();
    modules.set(module, lines.add(line));
  }
}
mkdirSync(join(OUT, "cases"), { recursive: true });
for (const [module, lines] of modules) {
  const used = new Set<string>();
  for (const line of lines) {
    for (const m of line.matchAll(/"\$replay":"(\w+)"/g)) used.add(m[1]!);
  }
  const all = [
    ...[...used].sort().map((key) => replays.get(key)!),
    ...[...lines].sort(),
  ];
  writeFileSync(
    join(OUT, "cases", `${module}.jsonl.gz`),
    gzipSync(all.join("\n"), { level: 9 }),
  );
}
