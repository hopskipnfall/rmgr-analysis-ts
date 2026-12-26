import type { Replay } from "@hopskipnfall/rmgr";
import { correctReplay } from "./correctReplay.js";

/**
 * Runs `compute` once per replay and hands every caller the same result. Several detectors and
 * stats build on the same passes over the frames. Callers must not modify what they get.
 * `compute` always sees the corrected replay, however the replay was loaded.
 */
export function perReplay<T>(
  compute: (replay: Replay) => T,
): (replay: Replay) => T {
  const results = new WeakMap<Replay, { readonly value: T }>();
  return (input) => {
    const replay = correctReplay(input);
    let result = results.get(replay);
    if (!result) {
      result = { value: compute(replay) };
      results.set(replay, result);
    }
    return result.value;
  };
}
