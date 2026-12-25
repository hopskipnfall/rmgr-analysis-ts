import { readFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig, type Plugin } from "vitest/config";

const SRC = join(import.meta.dirname, "../../src");
/** These only re-export. */
const ENTRY_POINTS = new Set(["index", "detectors", "drawing", "recovery"]);

/** Gives test files a recording version of each module they import from `src`. */
function recordImports(): Plugin {
  return {
    name: "record-imports",
    enforce: "pre",
    resolveId(source, importer) {
      const module = /^(?:\.|\.\.\/\.\.\/src)\/(\w+)\.js$/.exec(source)?.[1];
      if (!module || !importer?.endsWith(".test.ts")) return null;
      // Records whole tables instead.
      if (importer.endsWith("tables.test.ts")) return null;
      if (ENTRY_POINTS.has(module) || module === "record") return null;
      return `\0recorded:${module}`;
    },
    load(id) {
      const module = /^\0recorded:(\w+)$/.exec(id)?.[1];
      if (!module) return null;
      const code = readFileSync(join(SRC, `${module}.ts`), "utf8");
      const names = [
        ...code.matchAll(/^export (?:async )?(?:const|function) (\w+)/gm),
      ].map((m) => m[1]!);
      return [
        `import * as original from ${JSON.stringify(join(SRC, `${module}.ts`))};`,
        `import { recorded } from ${JSON.stringify(join(import.meta.dirname, "record.ts"))};`,
        ...[...new Set(names)].map(
          (n) =>
            `export const ${n} = recorded("${module}", "${n}", original.${n});`,
        ),
      ].join("\n");
    },
  };
}

export default defineConfig({
  root: join(import.meta.dirname, "../.."),
  plugins: [recordImports()],
  test: {
    include: ["src/*.test.ts", "scripts/conformance/*.test.ts"],
    setupFiles: [join(import.meta.dirname, "setup.ts")],
    testTimeout: 300_000,
    hookTimeout: 300_000,
    maxWorkers: 3,
  },
});
