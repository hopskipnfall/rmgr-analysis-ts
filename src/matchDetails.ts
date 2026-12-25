import {
  getSeatedPorts,
  type PortIndex,
  type Replay,
} from "@hopskipnfall/rmgr";
import {
  recordedRules,
  replayFormat,
  romRegion,
  type Rules,
} from "./matchFormat.js";

export interface MatchPlayer {
  readonly port: PortIndex;
  /** Empty if the replay has no name for the port. */
  readonly name: string;
  readonly characterId?: number;
  readonly startStocks: number;
  /** Stocks left when the recording stopped, counting the one in play: 0 is eliminated. */
  readonly finalStocks: number;
  /** Absent when `winnerPort` is null. */
  readonly won?: boolean;
}

/** What one match was and how it ended, as plain JSON data. */
export interface MatchDetails {
  readonly stageId?: number;
  readonly recordedAtEpochMillis: number;
  readonly frameCount: number;
  /** The ROM's region, for games that have one (not Remix). */
  readonly region?: "J" | "U";
  readonly rules: Rules;
  readonly format: ReturnType<typeof replayFormat>;
  /** Every seated player, in port order. */
  readonly players: readonly MatchPlayer[];
  /** Null when nobody can be said to have won. */
  readonly winnerPort: PortIndex | null;
  /** Not everyone started with the same number of stocks. */
  readonly unevenStockStart: boolean;
}

/** `MatchSettings.gameType` of a match played for points against the clock, not for stocks. */
const TIME_MODE = 1;

/** How many frames to search for the starting stock count. */
const START_SEARCH_FRAMES = 30;

function startStocksOf(replay: Replay, port: PortIndex): number {
  for (const frame of replay.frames.slice(0, START_SEARCH_FRAMES)) {
    const state = frame.ports[port]?.state;
    if (state && state.stocksRemaining >= 0) return state.stocksRemaining + 1;
  }
  return (replay.matchSettings?.stockCountSetting ?? 3) + 1;
}

function finalStocksOf(replay: Replay, port: PortIndex): number {
  // The recording stops before the frames show the last stock lost; the result has it.
  const remaining = replay.matchResult
    ? replay.matchResult.placements[port]
    : replay.frames[replay.frames.length - 1]?.ports[port]?.state
        ?.stocksRemaining;
  return remaining !== undefined && remaining >= 0 ? remaining + 1 : 0;
}

/**
 * Whoever has the most stocks left, however the match ended. With uneven starts that only says
 * something once everyone else is eliminated, and stocks cannot name one winner of a team game.
 */
function winnerOf(
  players: readonly MatchPlayer[],
  uneven: boolean,
  teams: boolean,
): PortIndex | null {
  if (players.length < 2 || (teams && players.length > 2)) return null;
  const most = Math.max(...players.map((p) => p.finalStocks));
  const [leader, ...tied] = players.filter((p) => p.finalStocks === most);
  if (!leader || tied.length > 0) return null;
  if (uneven && players.some((p) => p !== leader && p.finalStocks > 0)) {
    return null;
  }
  return leader.port;
}

export function describeMatch(replay: Replay): MatchDetails {
  const settings = replay.matchSettings;
  const seated: MatchPlayer[] = (getSeatedPorts(replay) as PortIndex[]).map(
    (port) => {
      const characterId = settings?.characterId[port];
      return {
        port,
        name: replay.matchStart.playerNames[port] || "",
        ...(characterId !== undefined ? { characterId } : {}),
        startStocks: startStocksOf(replay, port),
        finalStocks: finalStocksOf(replay, port),
      };
    },
  );
  const unevenStockStart = new Set(seated.map((p) => p.startStocks)).size > 1;
  const winnerPort =
    settings?.gameType === TIME_MODE
      ? null
      : winnerOf(seated, unevenStockStart, settings?.teamsEnabled ?? false);
  const region = romRegion(replay);
  return {
    ...(settings ? { stageId: settings.stageId } : {}),
    recordedAtEpochMillis: replay.header.recordedAtEpochMillis,
    frameCount: replay.frames.length,
    ...(region ? { region } : {}),
    rules: recordedRules(replay),
    format: replayFormat(replay),
    players:
      winnerPort === null
        ? seated
        : seated.map((p) => ({ ...p, won: p.port === winnerPort })),
    winnerPort,
    unevenStockStart,
  };
}
