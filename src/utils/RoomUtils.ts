import { groupBy } from 'lodash';
import { Filters, SerializeRoomPosition } from './Collections';
import { AddDirectionToPosition, RoomMapCoordinates, RoomPositionString } from './Position';
import { BodyCost, PartCounts } from './CreepUtils';
import { Logger } from './Logger';

export { AddDirectionToPosition, RoomMapCoordinates };
export type { ContainerAndAmount, ResourceContainer, StoreAmount, StoreTargetable } from './Position';

export interface HostileInfo {
  type: 'creep' | BuildableStructureConstant;
  id: Id<_HasId & _HasRoomPosition>;
  ownerUsername: string;
  pos: RoomPositionString;
  bodyCost?: number;
  partCounts?: { [part: string]: number };
}

export interface MiningPosition {
  source: Id<Source> | Id<StructureExtractor>;
  pos: RoomPositionString;
  priority: 1 | 2 | 3;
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

/*

  Standalone Functions/Types related to rooms.

*/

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

/**
 * Only structures beyond the controller-level allowance can be inactive, and `isActive()` is costly,
 * so it is consulted only for types that exceed it.
 *
 * `structures` must hold all of the room's own structures of every type it contains.
 */
export function FilterActive<T extends Structure>(room: Room, structures: readonly T[]): T[] {
  const controller = room.controller;
  if (!controller?.my) return structures.filter(s => s.isActive());

  const allowances = CONTROLLER_STRUCTURES as Record<string, Record<number, number> | undefined>;
  const counts = new Map<StructureConstant, number>();
  for (const s of structures) counts.set(s.structureType, (counts.get(s.structureType) ?? 0) + 1);
  return structures.filter(
    s => (counts.get(s.structureType) ?? 0) <= (allowances[s.structureType]?.[controller.level] ?? 0) || s.isActive(),
  );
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

          miningPositions.push({ source: s.id, pos: SerializeRoomPosition({ x, y, roomName: room.name }), priority });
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

/**
 * Check if a room is a highway room based on its coordinates.
 *
 * A room is considered a highway room if its X or Y coordinate is a multiple of 10.
 *
 * @param roomName The name of the room to check
 * @returns `true` if the room is a highway room, `false` otherwise
 */
export function IsAHighway(roomName: string): boolean {
  const [mapX, mapY] = RoomMapCoordinates(roomName);
  return mapX % 10 === 0 || mapY % 10 === 0;
}
