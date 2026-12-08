import type { Claim } from 'tasks/Claim';
import type { CreepRole } from 'types/roles';
import type { MiningPosition, RoomOrName } from 'types/room';
import type { Logger } from 'utils/Logger';
import { GetOrCreateCache, TickCacheBase } from 'utils/TickCache';

export const roomTickCacheKey = Symbol('roomTickCache');

export interface RoomTickCache extends TickCacheBase {
  log?: Logger<Room>;
  hostiles?: Creep[];
  myConstructionSites?: ConstructionSite[];
  damagedStructures?: AnyStructure[];
  repairPriority?: AnyStructure[] | null;
  towers?: StructureTower[];
  labs?: StructureLab[];
  ownedCreeps?: Creep[];
  assignedCreeps?: Creep[];
  assignedCreepsOfRole: { [roleName: CreepRole['roleName']]: Creep[] };
  assignedCreepsOfRoleGroup: { [roleGroupName: CreepRole['groupName']]: Creep[] };
  workableClaimedRooms?: Room[];
  workableAreaRoomNames?: Room['name'][];
  workableClaimedSources?: (Id<Source> | Id<StructureExtractor>)[];
  workableClaimedMiningPositions?: [RoomOrName, MiningPosition[]][];
  miningPositionKeys?: Set<string>;
  structuresCostMatrix?: CostMatrix;
  creepsCostMatrix?: CostMatrix;
  costMatrixIsStale: boolean;
  spawnsOrExtensions?: (StructureExtension | StructureSpawn)[];
  containers?: StructureContainer[];
  droppedResources?: Resource[];
  tombstones?: Tombstone[];
  links?: StructureLink[];
  usableStorage?: StructureStorage | null;
  eventsAccumulated: boolean;
  spawnBlocked: boolean;
  claimFlags?: Flag[];
  tryToClaim?: boolean;
  tryToReserve?: boolean;
  claimTask?: Claim | null;
}

declare global {
  interface Room {
    readonly TickCache: RoomTickCache;
  }
}

Object.defineProperties(Room.prototype, {
  TickCache: {
    configurable: true,
    get(this: Room): RoomTickCache {
      return GetOrCreateCache<RoomTickCache>(this, roomTickCacheKey, () => ({
        assignedCreepsOfRole: {},
        assignedCreepsOfRoleGroup: {},
        costMatrixIsStale: false,
        eventsAccumulated: false,
        spawnBlocked: false,
      }));
    },
  },
});
