import type { CreepRole } from 'types/roles';
import type { MiningPosition } from 'types/room';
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
  assignedCreeps?: Creep[];
  assignedCreepsOfRole: { [roleName: CreepRole['roleName']]: Creep[] };
  assignedCreepsOfRoleGroup: { [roleGroupName: CreepRole['groupName']]: Creep[] };
  workableClaimedRooms?: Room[];
  workableAreaRoomNames?: string[];
  workableClaimedSources?: (Id<Source> | Id<StructureExtractor>)[];
  workableClaimedMiningPositions?: [Room | string, MiningPosition[]][];
  miningPositionKeys?: Set<string>;
  structuresCostMatrix?: CostMatrix;
  creepsCostMatrix?: CostMatrix;
  costMatrixIsStale: boolean;
  spawnsOrExtensions?: (StructureExtension | StructureSpawn)[];
  containers?: StructureContainer[];
  droppedResources?: Resource[];
  tombstones?: Tombstone[];
  myCreeps?: Creep[];
  linkReceivers?: StructureLink[];
  linkSenders?: StructureLink[];
  usableStorage?: StructureStorage | null;
  eventsAccumulated: boolean;
  spawnBlocked: boolean;
  claimFlags?: Flag[];
  tryToClaim?: boolean;
  tryToReserve?: boolean;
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
