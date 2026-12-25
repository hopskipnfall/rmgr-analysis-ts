import * as parser from "@hopskipnfall/rmgr";
import { describe, expect, it } from "vitest";
import * as detectors from "./detectors.js";
import * as drawing from "./drawing.js";
import * as main from "./index.js";
import * as recovery from "./recovery.js";

const entryPoints: Record<string, object> = {
  main,
  detectors,
  drawing,
  recovery,
};

describe("entry points", () => {
  it.each(Object.keys(entryPoints))(
    "%s shares no name with the parser",
    (name) => {
      const names = Object.keys(entryPoints[name]!);
      expect(names.filter((n) => n in parser)).toEqual([]);
    },
  );

  it("mean the same thing by the same name", () => {
    const seen = new Map<string, unknown>();
    for (const entry of Object.values(entryPoints)) {
      for (const [name, value] of Object.entries(entry)) {
        expect(seen.get(name) ?? value, name).toBe(value);
        seen.set(name, value);
      }
    }
  });
});
