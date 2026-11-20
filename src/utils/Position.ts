export type RoomPositionString = string;

export type StoreTargetable = _HasId & _HasRoomPosition & { store: GenericStoreBase };
export type ResourceContainer = StoreTargetable | Resource;
export type StoreAmount = NonNullable<ReturnType<GenericStoreBase['getUsedCapacity']>>;
export type ContainerAndAmount = [ResourceContainer, StoreAmount];

export function SerializeRoomPositionTriple(x: number, y: number, roomName: string): RoomPositionString {
  return `${roomName}:${x}:${y}`;
}

export function SerializeRoomPosition(pos: RoomPosition): RoomPositionString {
  return SerializeRoomPositionTriple(pos.x, pos.y, pos.roomName);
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
  let x = mapX + offsetX;
  let y = mapY + offsetY;
  let ewOut = ew;
  let nsOut = ns;

  if (x < 0) {
    ewOut = ew === 'E' ? 'W' : 'E';
    x = -x - 1;
  }
  if (y < 0) {
    nsOut = ns === 'N' ? 'S' : 'N';
    y = -y - 1;
  }

  const worldSize = Game.map.getWorldSize();
  if (clamp) {
    x = Math.max(0, Math.min(worldSize - 1, x));
    y = Math.max(0, Math.min(worldSize - 1, y));
  } else {
    x = ((x % worldSize) + worldSize) % worldSize;
    y = ((y % worldSize) + worldSize) % worldSize;
  }
  return `${ewOut}${x}${nsOut}${y}`;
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

export type SerializedPath = string;

export function SerializePath(path: RoomPosition[]): SerializedPath {
  const moves: DirectionConstant[] = [];
  for (let index = 1; index < path.length; index++) moves.push(path[index - 1].getDirectionTo(path[index]));
  return SerializeRoomPosition(path[0]) + '|' + moves.join('');
}

export function DeserializePath(str: SerializedPath): RoomPosition[] {
  const [startStr, movesStr] = str.split('|');
  const path: RoomPosition[] = [DeserializeRoomPosition(startStr)];
  for (const move of movesStr)
    path.push(AddDirectionToPosition(path[path.length - 1], Number(move) as DirectionConstant, 1, false));
  return path;
}
