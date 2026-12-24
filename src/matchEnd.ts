import type { PortIndex, Replay } from "@hopskipnfall/rmgr";

/**
 * Whether the match ended with this port losing its last stock. The recording stops at that
 * moment, before the stock count or the action state shows it, so only the match result tells.
 */
export function lostLastStock(replay: Replay, port: PortIndex): boolean {
  return replay.matchResult?.placements[port] === -1;
}

/**
 * Whether this port lost its last stock and the frames never show it: they still have the port
 * on its last stock when the recording stops. Counting drops in `stocksRemaining` misses it.
 */
export function lastStockLossUnrecorded(
  replay: Replay,
  port: PortIndex,
): boolean {
  const last = replay.frames[replay.frames.length - 1]?.ports[port]?.state;
  return lostLastStock(replay, port) && last?.stocksRemaining === 0;
}
