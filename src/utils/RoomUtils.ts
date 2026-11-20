import { groupBy } from 'lodash';
import { Filters, RoomPositionString, SerializeRoomPosition, SerializeRoomPositionTriple } from './Collections';
import { BodyCost, PartCounts } from './CreepUtils';
import { Logger } from './Logger';

/*

  Standalone Functions/Types related to rooms.

*/

// GenericStoreBase rather than StoreDefinition so unlimited stores (ruins, tombstones) also match.
export type StoreTargetable = _HasId & _HasRoomPosition & { store: GenericStoreBase };
export type ResourceContainer = StoreTargetable | Resource;

// getUsedCapacity returns null only for resources the store type does not hold.
export type StoreAmount = NonNullable<ReturnType<GenericStoreBase['getUsedCapacity']>>;

export type ContainerAndAmount = [ResourceContainer, StoreAmount];

/* ------------- Interfaces ------------- */

export interface HostileInfo {
  type: 'creep' | BuildableStructureConstant;
  id: Id<_HasId & _HasRoomPosition>;
  ownerUsername: string;
  pos: RoomPositionString;
  bodyCost?: number;
  partCounts?: { [part: string]: number };
}

// A single Mining Position
export interface MiningPosition {
  source: Id<Source> | Id<StructureExtractor>;
  pos: RoomPositionString;
  priority: 1 | 2 | 3;
}

export function isEqualTo(a: MiningPosition, b: MiningPosition): boolean {
  return a.pos === b.pos && a.source === b.source;
}

export interface MineralInfo {
  id: Id<Mineral>;
  density: DensityConstant;
  mineralAmount: number;
  mineralType: MineralConstant;
  ticksToRegeneration?: number | undefined;
}

export interface DepositInfo {
  id: Id<Deposit>;
  depositType: DepositConstant;
  cooldown: number;
  lastCooldown: number;
  ticksToDecay: number;
}

/* ------------- Functions ------------- */

/**
 * Given a room, return a hostile info object for each hostile looking thing inside of it.
 * The list contains details about each non-neutral structure or creep not owned by us.
 * @param room The room to search in, must be visible.
 * @returns A homogenous list of hostile info.
 */
export function GetHostileInfo(room: Room): HostileInfo[] {
  const hostileCreeps = room.Hostiles.map(c => ({
    type: 'creep' as const,
    id: c.id,
    ownerUsername: c.owner.username,
    pos: SerializeRoomPosition(c.pos),
    bodyCost: BodyCost(c.body.map(p => p.type)),
    partCounts: PartCounts(c.body),
  }));

  const hostileStructures: HostileInfo[] = room
    .find(FIND_HOSTILE_STRUCTURES)
    .map(s => ({
      type: s.structureType as BuildableStructureConstant,
      id: s.id,
      ownerUsername: s.owner ? s.owner.username : '<unowned>',
      pos: SerializeRoomPosition(s.pos),
    }));

  return [...hostileCreeps, ...hostileStructures];
}

/**
 * Convert a list of hostile infos to a single line, ideal for logging.
 * @param infos A list of Hostile Info objects.
 * @returns A single compressed string suitable for logging.
 */
export function FormatHostileInfos(infos: HostileInfo[]): string {
  let report = '';
  const hostilesByOwner = groupBy(infos, h => h.ownerUsername);
  for (const owner in hostilesByOwner) {
    const structures = hostilesByOwner[owner].filter(h => h.type !== 'creep');
    const structureDetail = Object.entries(groupBy(structures, h => h.type)).reduceRight(
      (acc, e) => `${e[0]}: ${e[1].length}, ${acc}`,
      '',
    );
    report += `[${owner}: ${hostilesByOwner[owner].filter(h => h.type === 'creep').length} Creeps, ${structures.length} Structures: {${structureDetail}}]`;
  }
  return report;
}

/**
 * Fast Test to check if a creep would be able to stand on an arbitrary room position.
 * Meant for use in loops over an area.
 *
 * @param x 0-49
 * @param y 0-49
 * @param room The room we are checking in.
 * @param terrain A reference to the room's terrain (if you already have one available).
 * @returns `true` if a Creep would be able to stand on the given position.
 */
export function IsWalkable(x: number, y: number, room: Room, terrain: RoomTerrain = room.getTerrain()): boolean {
  // Get a reference to the actual position
  const pos = room.getPositionAt(x, y);

  // Can't stand on invalid positions.
  if (!pos) return false;

  // Can't stand on walls
  if (terrain.get(x, y) === TERRAIN_MASK_WALL) return false;

  for (const structure of pos.lookFor(LOOK_STRUCTURES)) {
    if (Filters.NonWalkableStructure(structure)) return false;
  }

  for (const structure of pos.lookFor(LOOK_CONSTRUCTION_SITES)) {
    if (Filters.NonWalkableStructure(structure)) return false;
  }

  // No other blockers, must be okay to stand there
  return true;
}

export function GetMineable(room: Room): (Source | StructureExtractor)[] {
  const sources: (Source | StructureExtractor)[] = room.find(FIND_SOURCES);
  if (CONTROLLER_STRUCTURES.extractor[room.controller?.level ?? 0] > 0)
    for (const extractor of room.find(FIND_MY_STRUCTURES, { filter: { structureType: STRUCTURE_EXTRACTOR } }))
      if (typeof extractor.isActive === 'function' && extractor.isActive()) {
        const mineral = extractor.pos.lookFor(LOOK_MINERALS).pop();
        if (!mineral || mineral.mineralAmount === 0) continue;
        sources.push(extractor as StructureExtractor);
      }

  return sources;
}

/**
 * For each source in the room, find all the positions around it that a miner could occupy.
 * @param room The room to search in, must be visible.
 * @returns A list of Mining Positions, that are readily serializable.
 */
export function GetMiningPositions(room: Room): MiningPosition[] {
  const sources = GetMineable(room);
  if (sources.length === 0) {
    Logger.warn('GetMinerPositions: No sources/extractors in room.', { '<room>': room });
  }

  let searched = 0;
  const terrain = room.getTerrain();
  const miningPositions = [];

  // Find all walkable positions around each mineable source or extractor.
  for (const s of sources)
    // Given the source.pos is the centre point
    // get the positions of all the surrounding spaces
    for (let x = s.pos.x - 1; x <= s.pos.x + 1; x++)
      for (let y = s.pos.y - 1; y <= s.pos.y + 1; y++) {
        searched++;
        if (x === s.pos.x && y === s.pos.y) continue; // Skip centre point
        if (IsWalkable(x, y, room, terrain)) {
          // Must be a valid spot for a creep to sit
          const position = room.getPositionAt(x, y);
          if (!position) continue;
          const structures = position.lookFor(LOOK_STRUCTURES);

          // Rank positions by priority:
          // If the position has a container on it, 1
          // Else if it is not on a road, 2
          // Else, 3
          const priority: MiningPosition['priority'] = structures.some(
            structure => structure.structureType === STRUCTURE_CONTAINER,
          )
            ? 1
            : structures.some(structure => structure.structureType === STRUCTURE_ROAD)
              ? 3
              : 2;

          miningPositions.push({ source: s.id, pos: SerializeRoomPositionTriple(x, y, room.name), priority });
        }
      }

  Logger.info('Found mineable positions.', { '<room>': room, searched, sources });
  return miningPositions;
}

export function RefreshRoomSnapshot(ttl: number, room: Room, scoutOrigin?: string): void {
  if (room.LastVisited && Game.time - room.LastVisited <= ttl) return;

  let distFromScoutOrigin: number | undefined;
  if (scoutOrigin) distFromScoutOrigin = Game.map.getRoomLinearDistance(room.name, scoutOrigin);
  if (room.LastVisited)
    Logger.info('Updating scouting report.', {
      scoutedRoom: room.name,
      distFromScoutOrigin,
      lastSeen: room.LastVisited,
      ticksSinceLastSeen: Game.time - room.LastVisited,
    });
  else Logger.info('Creating scouting report.', { scoutedRoom: room.name, distFromScoutOrigin });

  delete room.memory.lastVisited;
  delete room.memory.hasController;
  delete room.memory.numberOfSources;
  delete room.memory.mines;
  delete room.memory.status;
  delete room.memory.describeExits;
  delete room.memory.owner;
  delete room.memory.reservation;
  delete room.memory.mineral;
  delete room.memory.deposit;
  delete room.memory.hostiles;

  void [
    room.HasController,
    room.NumberOfSources,
    room.Mines,
    room.Status,
    room.DescribeExits,
    room.Owner,
    room.Reservation,
    room.Mineral,
    room.Deposit,
    room.ScoutedHostiles,
  ];
  room.ScoutedFromOutpost = scoutOrigin;
  room.DistFromOutpost = distFromScoutOrigin;
  room.LastVisited = Game.time;
}

export function FirstBodyByEnergyCapacity(
  room: Room,
  ...bodies: (BodyPartConstant[] | null | undefined)[]
): BodyPartConstant[] | null {
  for (const body of bodies) if (body && room.energyCapacityAvailable >= BodyCost(body)) return body;
  return null;
}

export function FirstBodyByEnergyAvailable(
  room: Room,
  ...bodies: (BodyPartConstant[] | null | undefined)[]
): BodyPartConstant[] | null {
  for (const body of bodies) if (body && room.energyAvailable >= BodyCost(body)) return body;
  return null;
}

export function GetMinesForRoom(room: Room | string, myUsername: string): MiningPosition[] {
  if (typeof room === 'string') {
    const unseenMemory = Memory.rooms[room];

    // No fallback for these since the room is not visible
    if (!unseenMemory || !unseenMemory.mines) {
      Logger.warn('No existing scouting report or mines found for room.', { room });
      return [];
    }

    // Don't return mines for hostile rooms, since we can
    // only mine neutral or owned rooms.
    if (unseenMemory.owner !== undefined && unseenMemory.owner !== myUsername) {
      Logger.warn('Room is currently hostile, skipping mining positions.', { room, unseenMemory });
      return [];
    }

    return unseenMemory.mines;
  }

  // Verify the room is actually a room and not a string
  if (!room || (room && !(room instanceof Room))) {
    Logger.warn('Room is falsy or not an instance of Room or string.', { room });
    return [];
  }

  const roomMemory = room.memory;

  // Check if the room is hostile and return empty before proceeding
  if (
    room.name in Game.rooms &&
    room.controller &&
    room.controller.owner &&
    room.controller.owner.username !== myUsername
  ) {
    Logger.warn('Room is currently hostile, skipping mining positions.', {
      '<room>': room,
      currentControllerUsername: room.controller.owner.username,
    });
    return [];
  } else if (roomMemory.owner !== undefined && roomMemory.owner !== myUsername) {
    Logger.warn('Room is currently hostile, skipping mining positions.', {
      '<room>': room,
      reportedControllerUsername: roomMemory.owner,
    });
    return [];
  }

  // Quick return if existing report has mines
  if (roomMemory.lastVisited !== undefined && roomMemory.mines !== undefined && roomMemory.mines.length > 0)
    return roomMemory.mines;

  if (roomMemory.lastVisited === undefined) {
    RefreshRoomSnapshot(CREEP_LIFE_TIME * 2, room);
    return room.Mines;
  } else {
    const mines = GetMiningPositions(room);
    room.Mines = mines;
    return mines;
  }
}

export function FindClosestOfRoom(roomNames: string[], targetRoomName: string): string | null {
  let closestRoom: string | null = null;
  let closestDistance = 10_000;
  for (const roomName of roomNames) {
    const distance = Game.map.getRoomLinearDistance(roomName, targetRoomName);
    if (distance < closestDistance) {
      closestRoom = roomName;
      closestDistance = distance;
    }
  }
  return closestRoom;
}

export function AddDirectionToPosition(
  pos: RoomPosition,
  direction: DirectionConstant,
  distance: number,
  clampToRoom = true,
  clampToWorld = true,
): RoomPosition {
  let newPosX = pos.x;
  let newPosY = pos.y;
  let newPosRoomName = pos.roomName;
  switch (direction) {
    case TOP:
      newPosY -= distance;
      break;
    case TOP_RIGHT:
      newPosY -= distance;
      newPosX += distance;
      break;
    case RIGHT:
      newPosX += distance;
      break;
    case BOTTOM_RIGHT:
      newPosY += distance;
      newPosX += distance;
      break;
    case BOTTOM:
      newPosY += distance;
      break;
    case BOTTOM_LEFT:
      newPosY += distance;
      newPosX -= distance;
      break;
    case LEFT:
      newPosX -= distance;
      break;
    case TOP_LEFT:
      newPosY -= distance;
      newPosX -= distance;
      break;
  }

  if (clampToRoom) {
    // Clamp x and y to the edge of the room
    newPosX = Math.max(0, Math.min(49, newPosX));
    newPosY = Math.max(0, Math.min(49, newPosY));
  } else {
    // Find out how many rooms we have moved in the x and y directions
    const mapDeltaX = Math.floor(newPosX / 50);
    const mapDeltaY = Math.floor(newPosY / 50);

    // Clamp the new x and y to the 0-49 range within the new room
    newPosX = ((newPosX % 50) + 50) % 50;
    newPosY = ((newPosY % 50) + 50) % 50;

    // Update the room name based on how many rooms we have moved in the x and y directions
    newPosRoomName = AddOffsetToRoomName(pos.roomName, mapDeltaX, mapDeltaY, clampToWorld);
  }

  return new RoomPosition(newPosX, newPosY, newPosRoomName);
}

/**
 * Add integer offset of rooms to a given room and return the new room name.
 *
 * Handles inflections about the North/South and East/West boundaries of the map.
 * (what would be -1 for an axis becomes 0 in the opposite quadrant).
 *
 * Also handles wrapping or clamping around the world boundaries based on the `clamp` parameter.
 *
 * @param roomName The name of the room to offset
 * @param offsetX The number of rooms to offset in the x direction
 * @param offsetY The number of rooms to offset in the y direction
 * @param clamp Whether to clamp the coordinates to the world size or wrap around
 * @returns The new room name after applying the offset
 */
export function AddOffsetToRoomName(roomName: string, offsetX: number, offsetY: number, clamp = true): string {
  const [mapX, mapY, ew, ns] = RoomMapCoordinates(roomName);
  const xInflection = mapX + offsetX < 0;
  const yInflection = mapY + offsetY < 0;
  const newEw = xInflection ? (ew === 'E' ? 'W' : 'E') : ew;
  const newNs = yInflection ? (ns === 'N' ? 'S' : 'N') : ns;
  const xAfterInflection = xInflection ? Math.abs(mapX + offsetX) - 1 : mapX + offsetX;
  const yAfterInflection = yInflection ? Math.abs(mapY + offsetY) - 1 : mapY + offsetY;
  const worldSize = Game.map.getWorldSize();
  const newX = clamp ? Math.max(0, Math.min(worldSize, xAfterInflection)) : xAfterInflection % worldSize;
  const newY = clamp ? Math.max(0, Math.min(worldSize, yAfterInflection)) : yAfterInflection % worldSize;
  return `${newEw}${newX}${newNs}${newY}`;
}

export function RoomMapCoordinates(roomName: string): [number, number, string, string] {
  const parsed = /^([WE])([0-9]+)([NS])([0-9]+)$/.exec(roomName);
  if (!parsed) {
    Logger.warn(`Invalid room name, unable to determine map coordinates`, { roomName });
    throw new Error(`Invalid room name: ${roomName}`);
  }
  const [, ew, mapX, ns, mapY] = parsed;
  return [Number(mapX), Number(mapY), ew, ns];
}

export function IsAHighway(roomName: string): boolean {
  const [mapX, mapY] = RoomMapCoordinates(roomName);
  return mapX % 10 === 0 || mapY % 10 === 0;
}
