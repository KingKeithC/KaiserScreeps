import { range } from 'lodash';
import { Logger } from './Logger';

export type RoomPositionString = string;

export type StoreTargetable = _HasId & _HasRoomPosition & { store: GenericStoreBase };
export type ResourceContainer = StoreTargetable | Resource;
export type StoreAmount = NonNullable<ReturnType<GenericStoreBase['getUsedCapacity']>>;
export type ContainerAndAmount = [ResourceContainer, StoreAmount];

export function SerializeRoomPosition(
  pos: RoomPosition | { x: number; y: number; roomName: string },
): RoomPositionString {
  const { x, y, roomName } = pos;
  return `${roomName}:${x}:${y}`;
}

export function DeserializeRoomPosition(str: RoomPositionString): RoomPosition {
  const [roomName, xStr, yStr] = str.split(':');
  return new RoomPosition(Number.parseInt(xStr, 10), Number.parseInt(yStr, 10), roomName);
}

export function RoomMapCoordinates(roomName: string): [number, number, string, string] {
  const parsed = /^([WE])([0-9]+)([NS])([0-9]+)$/.exec(roomName);
  if (!parsed) throw new Error(`Invalid room name: ${roomName}`);
  const [, ew, mapX, ns, mapY] = parsed;
  return [Number(mapX), Number(mapY), ew, ns];
}

export function AddOffsetToRoomName(roomName: string, offsetX: number, offsetY: number, clamp = true): string {
  const [mapX, mapY, ew, ns] = RoomMapCoordinates(roomName);
  const worldSize = Game.map.getWorldSize();
  const normalize = (coordinate: number): number => {
    if (clamp) return Math.max(-worldSize, Math.min(worldSize - 1, coordinate));
    const worldSpan = worldSize * 2;
    return ((((coordinate + worldSize) % worldSpan) + worldSpan) % worldSpan) - worldSize;
  };

  const x = normalize((ew === 'W' ? -mapX - 1 : mapX) + offsetX);
  const y = normalize((ns === 'N' ? -mapY - 1 : mapY) + offsetY);
  const ewOut = x < 0 ? 'W' : 'E';
  const nsOut = y < 0 ? 'N' : 'S';
  const mapXOut = x < 0 ? -x - 1 : x;
  const mapYOut = y < 0 ? -y - 1 : y;
  return `${ewOut}${mapXOut}${nsOut}${mapYOut}`;
}

export function AddDirectionToPosition(
  pos: RoomPosition,
  direction: DirectionConstant,
  distance: number,
  clampToRoom = true,
  clampToWorld = true,
): RoomPosition {
  let x = pos.x;
  let y = pos.y;
  switch (direction) {
    case TOP:
      y -= distance;
      break;
    case TOP_RIGHT:
      y -= distance;
      x += distance;
      break;
    case RIGHT:
      x += distance;
      break;
    case BOTTOM_RIGHT:
      y += distance;
      x += distance;
      break;
    case BOTTOM:
      y += distance;
      break;
    case BOTTOM_LEFT:
      y += distance;
      x -= distance;
      break;
    case LEFT:
      x -= distance;
      break;
    case TOP_LEFT:
      y -= distance;
      x -= distance;
      break;
  }
  if (clampToRoom) return new RoomPosition(Math.max(0, Math.min(49, x)), Math.max(0, Math.min(49, y)), pos.roomName);

  const roomDeltaX = Math.floor(x / 50);
  const roomDeltaY = Math.floor(y / 50);
  x = ((x % 50) + 50) % 50;
  y = ((y % 50) + 50) % 50;
  return new RoomPosition(x, y, AddOffsetToRoomName(pos.roomName, roomDeltaX, roomDeltaY, clampToWorld));
}

export const OK_MOVE_DONE = 1 as const;

export type MoveMode = 'long' | 'avoidCreeps';

export interface MoveGoal {
  pos: RoomPosition;
  range: number;
}
export type MoveGoals = RoomPosition | MoveGoal | MoveGoal[];

export type SerializedPath = string;
export interface SerializedMovePath {
  origin: RoomPositionString;
  goal: RoomPositionString;
  path: SerializedPath;
  time: number;
  moveMode: MoveMode;
  range: number;
  allowedRooms: string[];
  reversed?: boolean;
}

export interface MovePath {
  origin: RoomPosition;
  goal: RoomPosition;
  path: RoomPosition[];
  time: number;
  moveMode: MoveMode;
  range: number;
  allowedRooms: string[];
  reversed?: boolean;
}

export function PositionsAreAdjacent(pos1: RoomPosition, pos2: RoomPosition): boolean {
  const xDiff = Math.abs(pos1.x - pos2.x);
  const yDiff = Math.abs(pos1.y - pos2.y);
  if (pos1.roomName !== pos2.roomName) return false;
  if (xDiff === 0 && yDiff === 0) return false;
  return xDiff <= 1 && yDiff <= 1;
}

export function SerializePath(path: RoomPosition[]): SerializedPath {
  const [origin, ...rest] = path;
  let last = origin;

  const moves: DirectionConstant[] = [];
  for (const next of rest) {
    moves.push(last.getDirectionTo(next));
    last = next;
  }
  return SerializeRoomPosition(origin) + '|' + moves.join('');
}

// Offsets indexed by direction constant (1-8); index 0 is unused.
const DIRECTION_DX = [0, 0, 1, 1, 1, 0, -1, -1, -1] as const;
const DIRECTION_DY = [0, -1, -1, 0, 1, 1, 1, 0, -1] as const;

export function DeserializePath(str: SerializedPath): RoomPosition[] {
  const [startStr, movesStr] = str.split('|');
  const path: RoomPosition[] = [DeserializeRoomPosition(startStr)];
  for (const move of movesStr) {
    const direction = Number(move) as DirectionConstant;
    const last = path[path.length - 1];
    const x = last.x + DIRECTION_DX[direction];
    const y = last.y + DIRECTION_DY[direction];
    // Steps inside the room skip the room-name arithmetic, which is only needed when crossing an edge.
    if (x >= 0 && x <= 49 && y >= 0 && y <= 49) path.push(new RoomPosition(x, y, last.roomName));
    else path.push(AddDirectionToPosition(last, direction, 1, false));
  }
  return path;
}

export function ReverseMovePath(input: MovePath): MovePath {
  const reversedPath = [...input.path].reverse();
  return {
    origin: input.goal,
    goal: input.origin,
    path: reversedPath,
    time: Game.time,
    moveMode: input.moveMode,
    range: input.range,
    allowedRooms: input.allowedRooms,
    reversed: true,
  };
}

export function SerializeMovePath(input: MovePath): SerializedMovePath {
  return {
    origin: SerializeRoomPosition(input.origin),
    goal: SerializeRoomPosition(input.goal),
    path: SerializePath(input.path),
    time: input.time,
    moveMode: input.moveMode,
    range: input.range,
    allowedRooms: input.allowedRooms,
    reversed: input.reversed,
  };
}

export function DeserializeMovePath(input: SerializedMovePath): MovePath {
  return {
    origin: DeserializeRoomPosition(input.origin),
    goal: DeserializeRoomPosition(input.goal),
    path: DeserializePath(input.path),
    time: input.time,
    moveMode: input.moveMode,
    range: input.range,
    allowedRooms: input.allowedRooms,
    reversed: input.reversed,
  };
}

export function* IterRing(
  room: Room,
  origin: RoomPosition,
  maxRadius: number,
  minRadius = 0,
): IterableIterator<[number, RoomPosition]> {
  if (room.name !== origin.roomName) {
    Logger.crit(`Origin point not in given room.`, { '<room>': room, origin });
    return;
  }

  if (minRadius < 0) {
    Logger.crit(`Minimum radius cannot be negative.`, { '<room>': room, origin });
    return;
  }

  if (maxRadius < minRadius) {
    Logger.crit(`Maximum radius cannot be smaller than minimum radius.`, { '<room>': room, origin });
    return;
  }

  if (maxRadius === 0 && minRadius === 0) {
    Logger.crit(`Radius is 0 and origin is not included.`, { '<room>': room, origin });
    return;
  } else if (minRadius === 0) return yield [0, origin];

  for (let r = minRadius; r <= maxRadius; r++) {
    // Set weight of ascending left and right columns
    const yOffs = range(-r, r + 1);
    for (const yOff of yOffs) {
      const left = room.getPositionAt(origin.x - r, origin.y + yOff);
      if (left) yield [r, left]; // Left side
      const right = room.getPositionAt(origin.x + r, origin.y + yOff);
      if (right) yield [r, right]; // Right side
    }

    // Set weight of ascending top and bottom rows (except the corners)
    const xOffs = r === 1 ? [0] : range(-(r - 1), r);
    for (const xOff of xOffs) {
      const top = room.getPositionAt(origin.x + xOff, origin.y - r);
      if (top) yield [r, top]; // Top side
      const bottom = room.getPositionAt(origin.x + xOff, origin.y + r);
      if (bottom) yield [r, bottom]; // Bottom Side
    }
  }
}

/**
 *
 * Given the origin point (`x`, `y`), and radius `r` yield the positions at `O` that form concentric rings around it, plus a weight based on the distance from the origin.
 *
 *  - <- x -> +
 * -
 * ^
 * |          r=0
 * y    O     H=1
 * |          W=1
 * v          T=1
 * +
 *     OOO    r=1
 *     OxO    H=3
 *     OOO    W=1
 *            T=8
 *    OOOOO
 *    OxxxO   r=2
 *    OxxxO   H=5
 *    OxxxO   W=3
 *    OOOOO   T=16
 *   OOOOOOO
 *   OxxxxxO
 *   OxxxxxO   r=3
 *   OxxxxxO   H=7
 *   OxxxxxO   W=5
 *   OxxxxxO   T=24
 *   OOOOOOO
 *
 * @param room The room in which to perform the ring search.
 * @param originX
 * @param originY
 * @param radius
 * @param minWeight
 * @param maxWeight
 * @param falloff
 * @param includeOrigin
 */
export function* RingWeight(
  room: Room,
  originX: number,
  originY: number,
  radius: number,
  minWeight: number,
  maxWeight: number,
  falloff: number,
): IterableIterator<[number, number, number]> {
  const originPosition = room.getPositionAt(originX, originY);
  if (!originPosition) {
    Logger.crit(`Invalid origin position.`, { '<room>': room, originX, originY });
    return;
  }

  for (const [r, pos] of IterRing(room, originPosition, radius, radius)) {
    const weight = Math.max(minWeight, maxWeight - r * falloff);
    yield [pos.x, pos.y, weight];
  }
}

export function AdjacentTo<T extends _HasRoomPosition>(pos: RoomPosition, items: readonly T[]): T[] {
  return items.filter(
    ({ pos: p }) => p.roomName === pos.roomName && Math.abs(p.x - pos.x) <= 1 && Math.abs(p.y - pos.y) <= 1,
  );
}
