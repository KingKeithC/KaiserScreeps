import { flatten, unique } from 'lodash';
import { RoomPathCosts } from 'Data';
import type { MiningPosition, RoomOrName } from 'types/room';
import { Filters } from 'utils/Collections';
import { RingWeight } from 'utils/Position';
import { GetHostileInfo, GetMinesForRoom, IsWalkable } from 'utils/RoomUtils';

declare global {
  interface RoomMemory {
    claimedNearby?: Room['name'][];
    pathfindingCostMatrixDate?: Game['time'];
    pathfindingCostMatrix?: number[];
  }

  interface Room {
    readonly ClaimFlags: Flag[];
    readonly TryToReserve: boolean;
    readonly TryToClaim: boolean;
    ClaimedNearby: Room['name'][];
    readonly IsWorkable: boolean;
    readonly HostilesByRoom: [RoomOrName, Creep[]][];
    readonly WorkableClaimedRooms: Room[];
    // This room plus the claimed rooms it works, by name.
    readonly WorkableAreaRoomNames: Room['name'][];
    readonly StructuresCostMatrix: CostMatrix;
    readonly CreepsCostMatrix: CostMatrix;
    CostMatrixIsStale: boolean;
    readonly WorkableClaimedMiningPositions: [RoomOrName, MiningPosition[]][];
    HasWorkableMiningPosition(source: MiningPosition['source'], pos: MiningPosition['pos']): boolean;
    readonly WorkableClaimedSources: (Id<Source> | Id<StructureExtractor>)[];
    OnClaimBecomesHostile(disowned: RoomOrName): void;
    OnClaimBecomesSelfSufficient(room: Room): void;
    ClearStructureDependentData(): void;
    MapWithRoomsInClaimedArea<T>(mapper: (r: RoomOrName) => T, includeMainRoom?: boolean): [RoomOrName, T][];
  }
}

function notify(message: string): void {
  if (!('sim' in Game.rooms)) Game.notify(message);
}

Object.defineProperties(Room.prototype, {
  ClaimFlags: {
    configurable: true,
    get(this: Room): Flag[] {
      return (this.TickCache.claimFlags ??= this.find(FIND_FLAGS).filter(f => f.name.startsWith('Claim')));
    },
  },
  TryToReserve: {
    configurable: true,
    get(this: Room): boolean {
      return (this.TickCache.tryToReserve ??= false);
    },
  },
  TryToClaim: {
    configurable: true,
    get(this: Room): boolean {
      return (this.TickCache.tryToClaim ??= false);
    },
  },
  ClaimedNearby: {
    configurable: true,
    get(this: Room): Room['name'][] {
      return (this.memory.claimedNearby ??= []);
    },
    set(this: Room, value: Room['name'][]) {
      this.memory.claimedNearby = unique(value);
    },
  },
  IsWorkable: {
    configurable: true,
    get(this: Room): boolean {
      return this.Owner === this.colony.username || this.Owner === undefined;
    },
  },
  HostilesByRoom: {
    configurable: true,
    get(this: Room): [RoomOrName, Creep[]][] {
      return this.MapWithRoomsInClaimedArea(mr => (mr instanceof Room ? mr.Hostiles : []), true);
    },
  },
  WorkableClaimedRooms: {
    configurable: true,
    get(this: Room): Room[] {
      const state = this.TickCache;
      if (state.workableClaimedRooms !== undefined) return state.workableClaimedRooms;

      const workable: Room[] = [];
      const username = this.colony.username;
      for (const name of this.ClaimedNearby) {
        const roomMemory = Memory.rooms[name];

        if (name in Game.rooms) {
          const room = Game.rooms[name];
          if (room.controller === undefined || room.controller.owner === undefined) {
            // Neutral Room - safe to work
            workable.push(room);
            continue;
          } else if (username !== undefined && room.controller.owner.username === username) {
            //  My room
            if (room.find(FIND_MY_SPAWNS).length === 0) {
              // Not Self-Sufficient - keep working
              workable.push(room);
            } else {
              // Self-Sufficient - disown
              this.log.info('Claimed room is self-sufficient; removing claim.', { claimedRoomName: name });
              this.ClaimedNearby = this.ClaimedNearby.filter(cr => cr !== name);
              this.OnClaimBecomesSelfSufficient(room);
            }
            continue;
          } else if (username !== undefined && room.controller.owner.username !== username) {
            // Hostile Room
            this.log.crit('Claimed room is now hostile; removing claim.', {
              '<rate>': 10,
              claimedRoomName: name,
              newOwner: room.controller.owner.username,
            });
            this.ClaimedNearby = this.ClaimedNearby.filter(cr => cr !== name);
            this.OnClaimBecomesHostile(room);
            continue;
          }
        } else if (
          roomMemory !== undefined &&
          username !== undefined &&
          roomMemory.owner !== undefined &&
          roomMemory.owner !== username
        ) {
          // Hostile Room
          this.log.crit('Claimed room is not invisible, but reports say hostile; removing claim.', {
            '<rate>': 10,
            claimedRoomName: name,
            scoutingReportOwner: roomMemory.owner,
          });
          this.ClaimedNearby = this.ClaimedNearby.filter(cr => cr !== name);
          this.OnClaimBecomesHostile(name);
          continue;
        }
      }
      return (state.workableClaimedRooms = workable);
    },
  },
  WorkableAreaRoomNames: {
    configurable: true,
    get(this: Room): Room['name'][] {
      const state = this.TickCache;
      return (state.workableAreaRoomNames ??= [this.name, ...this.WorkableClaimedRooms.map(room => room.name)]);
    },
  },
  // Cached in memory, then deserialized once per tick.
  StructuresCostMatrix: {
    configurable: true,
    get(this: Room): CostMatrix {
      const state = this.TickCache;
      if (state.structuresCostMatrix !== undefined) return state.structuresCostMatrix;

      const globallyCached = this.colony.GetStructureCostMatrix(this.name);
      if (globallyCached !== undefined) return (state.structuresCostMatrix = globallyCached);

      if (this.memory.pathfindingCostMatrix !== undefined)
        return (state.structuresCostMatrix = this.colony.SetStructureCostMatrix(
          this.name,
          PathFinder.CostMatrix.deserialize(this.memory.pathfindingCostMatrix),
        ));

      updateStructuresCostMatrix(this);
      const matrix = state.structuresCostMatrix;
      if (matrix === undefined) throw new Error('Cost Matrix was undefined after calling UpdateCostMatrix().');
      return matrix;
    },
  },
  CreepsCostMatrix: {
    configurable: true,
    get(this: Room): CostMatrix {
      const state = this.TickCache;
      if (state.creepsCostMatrix) return state.creepsCostMatrix;

      // Start from the structures matrix
      const matrix = (state.creepsCostMatrix = this.StructuresCostMatrix.clone());

      // Blot out the positions of all creeps in the room
      for (const creep of this.find(FIND_CREEPS)) matrix.set(creep.pos.x, creep.pos.y, RoomPathCosts.Unwalkable);

      // Don't bother saving the matrix since it's only valid for this tick
      return matrix;
    },
  },
  CostMatrixIsStale: {
    configurable: true,
    get(this: Room): boolean {
      return this.TickCache.costMatrixIsStale;
    },
    set(this: Room, value: boolean) {
      this.TickCache.costMatrixIsStale = value;
    },
  },
  WorkableClaimedMiningPositions: {
    configurable: true,
    get(this: Room): [RoomOrName, MiningPosition[]][] {
      const state = this.TickCache;
      if (state.workableClaimedMiningPositions !== undefined) return state.workableClaimedMiningPositions;
      const username = this.colony.username;
      return (state.workableClaimedMiningPositions = this.MapWithRoomsInClaimedArea(
        cr => (cr instanceof Room ? cr.Mines : username === undefined ? [] : GetMinesForRoom(cr, username)),
        true,
      ));
    },
  },
  WorkableClaimedSources: {
    configurable: true,
    get(this: Room): (Id<Source> | Id<StructureExtractor>)[] {
      const state = this.TickCache;
      if (state.workableClaimedSources === undefined) {
        const mineSources = this.WorkableClaimedMiningPositions.map(pair => pair[1].map(mp => mp.source));
        state.workableClaimedSources = unique(flatten(mineSources));
      }
      return state.workableClaimedSources;
    },
  },
});

Room.prototype.HasWorkableMiningPosition = function (
  this: Room,
  source: MiningPosition['source'],
  pos: MiningPosition['pos'],
): boolean {
  const state = this.TickCache;
  if (state.miningPositionKeys === undefined) {
    const keys = new Set<string>();
    for (const [_room, mines] of this.WorkableClaimedMiningPositions)
      for (const mine of mines) keys.add(`${mine.source}|${mine.pos}`);
    state.miningPositionKeys = keys;
  }
  return state.miningPositionKeys.has(`${source}|${pos}`);
};

Room.prototype.MapWithRoomsInClaimedArea = function <T>(
  this: Room,
  mapper: (r: RoomOrName) => T,
  includeMainRoom = true,
): [RoomOrName, T][] {
  const ret: [RoomOrName, T][] = [];

  if (includeMainRoom) ret.push([this, mapper(this)]);
  for (const name of this.ClaimedNearby) {
    const otherRoom = this.colony.Rooms.get(name);
    if (otherRoom && !otherRoom.controller?.my) ret.push([otherRoom, mapper(otherRoom)]);
    else ret.push([name, mapper(name)]);
  }

  return ret;
};

Room.prototype.OnClaimBecomesHostile = function (this: Room, disowned: RoomOrName): void {
  const hostileInfo = disowned instanceof Room ? '\n' + JSON.stringify(GetHostileInfo(disowned)) : '';
  const roomName = disowned instanceof Room ? disowned.name : disowned;
  notify(`OH NO! Room ${roomName} (claimed by ${this.name}) is now hostile as of ${Game.time}!${hostileInfo}`);
};

Room.prototype.OnClaimBecomesSelfSufficient = function (this: Room, room: Room): void {
  notify(`HOORAY! Room ${room.name} (claimed by ${this.name}) is now self-sufficient as of ${Game.time} :)`);
};

Room.prototype.ClearStructureDependentData = function (this: Room): void {
  this.log.warn('Clearing structure-dependent room data.');
  const state = this.TickCache;

  // Clear cost matricies
  this.memory.pathfindingCostMatrix = undefined;
  this.memory.pathfindingCostMatrixDate = undefined;
  this.colony.ClearStructureCostMatrix(this.name);
  state.structuresCostMatrix = undefined;
  state.creepsCostMatrix = undefined;

  // Also clear the list of mining positions
  this.memory.mines = undefined;
};

function updateStructuresCostMatrix(room: Room): void {
  room.log.info('Updating cost matrix.');
  const matrix = new PathFinder.CostMatrix();
  const terrain = room.getTerrain();
  const sources = room.find(FIND_SOURCES);

  // Set roads to cheapest cost
  for (const s of room.find(FIND_STRUCTURES, { filter: Filters.StructureRoad }))
    matrix.set(s.pos.x, s.pos.y, RoomPathCosts.RoadCost);

  // Bias pathing to avoid sources
  for (const source of sources)
    for (const [sx, sy, sw] of RingWeight(
      room,
      source.pos.x,
      source.pos.y,
      RoomPathCosts.SourceRadius,
      RoomPathCosts.SourceBiasMin,
      RoomPathCosts.SourceBiasMax,
      RoomPathCosts.SourceBiasFalloff,
    ))
      if (IsWalkable(sx, sy, room, terrain)) matrix.set(sx, sy, sw);

  // Bias pathing to avoid controller
  if (room.controller)
    for (const [cx, cy, cw] of RingWeight(
      room,
      room.controller.pos.x,
      room.controller.pos.y,
      RoomPathCosts.ControllerBiasRadius,
      RoomPathCosts.ControllerBiasMin,
      RoomPathCosts.ControllerBiasMax,
      RoomPathCosts.ControllerBiasFalloff,
    ))
      if (IsWalkable(cx, cy, room, terrain)) matrix.set(cx, cy, cw);

  // Blot out unwalkable structures
  for (const s of room.find(FIND_STRUCTURES, { filter: Filters.NonWalkableStructure }))
    matrix.set(s.pos.x, s.pos.y, RoomPathCosts.Unwalkable);

  // Blot out unwalkable construction sites
  for (const s of room.find(FIND_CONSTRUCTION_SITES, { filter: Filters.NonWalkableStructure }))
    matrix.set(s.pos.x, s.pos.y, RoomPathCosts.Unwalkable);

  // Blot out exits
  for (const s of room.find(FIND_EXIT)) matrix.set(s.x, s.y, RoomPathCosts.ExitCost);

  // Blot out sources
  for (const s of sources) matrix.set(s.pos.x, s.pos.y, RoomPathCosts.Unwalkable);

  // Cache
  room.TickCache.structuresCostMatrix = room.colony.SetStructureCostMatrix(room.name, matrix);

  // Memoize
  room.memory.pathfindingCostMatrix = matrix.serialize();
  room.CostMatrixIsStale = false;
}
