import { parseReplay, type Replay } from "@hopskipnfall/rmgr";
import { improveComboMeter } from "./comboMeter.js";
import { assignItemHolders } from "./itemHolders.js";

/**
 * The replay as the library reads it: with the improved combo meter, and with the holders of held
 * bombs. Every detector does this itself, so that it does not matter how the replay was loaded.
 */
export function correctReplay(replay: Replay): Replay {
  return assignItemHolders(improveComboMeter(replay));
}

/** Parses a replay for viewing or analysis, with the corrections that older recordings need. */
export async function readReplay(bytes: Uint8Array): Promise<Replay> {
  return correctReplay(await parseReplay(bytes));
}
