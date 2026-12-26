/**
 * Who holds Link's bomb, in replays that do not say (`smash64` familyVersion 6 and older).
 *
 * Those record a held bomb at its offset from the holder's hand, not at a place on the stage. A
 * fighter comes to hold one by pulling it out (Link's down special) or by picking up a free one.
 */
import {
  ITKind,
  ItemLinkId,
  isItemHeld,
  type Frame,
  type ItemUpdate,
  type PortIndex,
  type Replay,
} from "@hopskipnfall/rmgr";
import { isLinkLike } from "./characterSpecials.js";
import { keepImprovedComboMeter } from "./comboMeter.js";

const HAND_OFFSET = { x: -69.791, y: 341.639, z: 113.819 };
const OFFSET_TOLERANCE = 0.01;
/** Picking an item up. */
const LIGHT_GET_STATE = 0x64;
/** Link's down special, on the ground and in the air. */
const PULL_STATES: ReadonlySet<number> = new Set([0xeb, 0xec]);
const PORTS = [0, 1, 2, 3] as const;

interface Point {
  readonly x: number;
  readonly y: number;
}

/** Decided by the file alone, never by what its items look like. */
const recordsHolders = (replay: Replay) =>
  replay.hasItemHolderData === true || (replay.header?.familyVersion ?? 0) >= 7;

const isBomb = (item: ItemUpdate) =>
  item.linkId === ItemLinkId.Item && item.kind === ITKind.Bomb;

const isAtHandOffset = (item: ItemUpdate) =>
  Math.abs(item.positionX - HAND_OFFSET.x) <= OFFSET_TOLERANCE &&
  Math.abs(item.positionY - HAND_OFFSET.y) <= OFFSET_TOLERANCE &&
  Math.abs(item.positionZ - HAND_OFFSET.z) <= OFFSET_TOLERANCE;

/** The fighter nearest `from` who is picking something up. */
function pickingUp(
  frame: Frame,
  from: Point,
  taken: ReadonlySet<PortIndex>,
): PortIndex | undefined {
  let best: PortIndex | undefined;
  let bestDistance = Infinity;
  for (const port of PORTS) {
    const state = frame.ports[port]?.state;
    if (taken.has(port) || state?.actionStateId !== LIGHT_GET_STATE) continue;
    const dx = state.positionX - from.x;
    const dy = state.positionY - from.y;
    const distance = dx * dx + dy * dy;
    if (distance < bestDistance) {
      best = port;
      bestDistance = distance;
    }
  }
  return best;
}

/** The Link furthest into pulling a bomb out. */
function pulling(
  frame: Frame,
  taken: ReadonlySet<PortIndex>,
): PortIndex | undefined {
  let best: PortIndex | undefined;
  let bestFrames = -Infinity;
  for (const port of PORTS) {
    const state = frame.ports[port]?.state;
    if (!state || taken.has(port)) continue;
    if (!isLinkLike(state.characterId)) continue;
    if (!PULL_STATES.has(state.actionStateId)) continue;
    if (state.actionFrameCounter > bestFrames) {
      best = port;
      bestFrames = state.actionFrameCounter;
    }
  }
  return best;
}

function findHolders(replay: Replay): Replay {
  // The bombs of the frame before, by object address.
  let heldBy = new Map<number, PortIndex>();
  let freeAt = new Map<number, Point>();
  let changed = false;

  const frames = replay.frames.map((frame): Frame => {
    const before = { heldBy, freeAt };
    heldBy = new Map();
    freeAt = new Map();
    const bombs = frame.items?.filter(isBomb);
    if (!bombs?.length) return frame;

    const taken = new Set<PortIndex>();
    const found = new Map<ItemUpdate, PortIndex>();
    const hold = (item: ItemUpdate, port: PortIndex) => {
      heldBy.set(item.objectAddress, port);
      taken.add(port);
    };
    const unclaimed: ItemUpdate[] = [];
    // Bombs already in a hand first, so that their holders cannot take another.
    for (const item of bombs) {
      const port = before.heldBy.get(item.objectAddress);
      if (item.holderPort !== undefined || !isAtHandOffset(item)) {
        if (isItemHeld(item)) hold(item, item.holderPort as PortIndex);
        else freeAt.set(item.objectAddress, position(item));
      } else if (port !== undefined) {
        found.set(item, port);
        hold(item, port);
      } else {
        unclaimed.push(item);
      }
    }
    for (const item of unclaimed) {
      const from = before.freeAt.get(item.objectAddress);
      const port =
        (from && pickingUp(frame, from, taken)) ?? pulling(frame, taken);
      if (port === undefined) continue;
      found.set(item, port);
      hold(item, port);
    }

    if (found.size === 0) return frame;
    changed = true;
    const items = frame.items!.map((item) => {
      const holderPort = found.get(item);
      return holderPort === undefined ? item : { ...item, holderPort };
    });
    return { ...frame, items };
  });

  return changed ? { ...replay, frames } : replay;
}

const position = (item: ItemUpdate): Point => ({
  x: item.positionX,
  y: item.positionY,
});

/** Each replay seen, and each result, mapped to its converted form. */
const assigned = new WeakMap<Replay, Replay>();

/**
 * Returns the replay with `holderPort` set on every held bomb of a file that does not record item
 * holders. A file that does (`familyVersion` 7 and later) is returned as it is.
 *
 * A held bomb's `positionX/Y/Z` stay as recorded, and are not a place on the stage: draw it with
 * `getHeldItemPlacement`. `hasItemHolderData` still describes the file. A replay is converted once,
 * and a converted one is returned as is. `readReplay` and every detector do this themselves.
 */
export function assignItemHolders(replay: Replay): Replay {
  if (recordsHolders(replay)) return replay;
  let result = assigned.get(replay);
  if (!result) {
    result = findHolders(replay);
    assigned.set(replay, result);
    assigned.set(result, result);
    keepImprovedComboMeter(replay, result);
  }
  return result;
}
