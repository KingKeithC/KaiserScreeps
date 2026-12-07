import { Filters } from 'utils/Collections';
import type { HostileInfo } from 'types/room';
import { FilterActive, GetHostileInfo } from 'utils/RoomUtils';
import { GetHighestRepairPriority } from 'utils/RepairUtils';

declare global {
  interface Room {
    readonly Hostiles: Creep[];
    readonly MyConstructionSites: ConstructionSite[];
    readonly DamagedStructures: AnyStructure[];
    readonly RepairPriority: AnyStructure[] | null;
    readonly Towers: StructureTower[];
    readonly Labs: StructureLab[];
    readonly HostileStructuresByOwner: Record<Owner['username'], AnyOwnedStructure[]>;
    readonly HostileInfo: HostileInfo[];
    readonly Ramparts: StructureRampart[];
    readonly Roads: StructureRoad[];
    readonly UsableStorage: StructureStorage | null;
    readonly SpawnsOrExtensions: (StructureExtension | StructureSpawn)[];
    readonly Containers: StructureContainer[];
    readonly DroppedResources: Resource[];
    readonly Tombstones: Tombstone[];
    readonly MyCreeps: Creep[];
    readonly ConstructionSites: ConstructionSite[];
    readonly LinkReceivers: StructureLink[];
    readonly LinkSenders: StructureLink[];
  }
}

Object.defineProperties(Room.prototype, {
  Hostiles: {
    configurable: true,
    get(this: Room): Creep[] {
      return (this.TickCache.hostiles ??= this.find(FIND_HOSTILE_CREEPS));
    },
  },
  MyConstructionSites: {
    configurable: true,
    get(this: Room): ConstructionSite[] {
      return (this.TickCache.myConstructionSites ??= this.find(FIND_MY_CONSTRUCTION_SITES));
    },
  },
  DamagedStructures: {
    configurable: true,
    get(this: Room): AnyStructure[] {
      return (this.TickCache.damagedStructures ??= this.find(FIND_STRUCTURES, { filter: Filters.Damaged }));
    },
  },
  RepairPriority: {
    configurable: true,
    get(this: Room): AnyStructure[] | null {
      return (this.TickCache.repairPriority ??= GetHighestRepairPriority(this, this.DamagedStructures));
    },
  },
  Towers: {
    configurable: true,
    get(this: Room): StructureTower[] {
      return (this.TickCache.towers ??= this.find(FIND_MY_STRUCTURES, { filter: Filters.StructureTower }));
    },
  },
  Labs: {
    configurable: true,
    get(this: Room): StructureLab[] {
      return (this.TickCache.labs ??= this.find(FIND_MY_STRUCTURES, { filter: Filters.StructureLab }));
    },
  },
  HostileStructuresByOwner: {
    configurable: true,
    get(this: Room): Record<Owner['username'], AnyOwnedStructure[]> {
      const structures: Record<string, AnyOwnedStructure[]> = {};
      for (const structure of this.find(FIND_HOSTILE_STRUCTURES)) {
        const owner = structure.owner?.username ?? '<none>';
        (structures[owner] ??= []).push(structure);
      }
      return structures;
    },
  },
  HostileInfo: {
    configurable: true,
    get(this: Room): HostileInfo[] {
      return GetHostileInfo(this);
    },
  },
  Ramparts: {
    configurable: true,
    get(this: Room): StructureRampart[] {
      return this.find(FIND_MY_STRUCTURES, { filter: Filters.StructureRampart });
    },
  },
  Roads: {
    configurable: true,
    get(this: Room): StructureRoad[] {
      return this.find(FIND_STRUCTURES, { filter: Filters.StructureRoad });
    },
  },
  UsableStorage: {
    configurable: true,
    get(this: Room): StructureStorage | null {
      const state = this.TickCache;
      if (state.usableStorage !== undefined) return state.usableStorage;
      const storage = this.storage;
      const usable =
        storage !== undefined &&
        Filters.UsableStorage(storage, this.StorageWartimeEnergyBuffer) &&
        FilterActive(this, [storage]).length > 0;
      return (state.usableStorage = usable ? storage : null);
    },
  },
  SpawnsOrExtensions: {
    configurable: true,
    get(this: Room): (StructureExtension | StructureSpawn)[] {
      const state = this.TickCache;
      if (state.spawnsOrExtensions !== undefined) return state.spawnsOrExtensions;
      return (state.spawnsOrExtensions = FilterActive(
        this,
        this.find(FIND_MY_STRUCTURES, { filter: Filters.StructureSpawnOrExtension }),
      ));
    },
  },
  Containers: {
    configurable: true,
    get(this: Room): StructureContainer[] {
      return (this.TickCache.containers ??= this.find(FIND_STRUCTURES, { filter: Filters.StructureContainer }));
    },
  },
  DroppedResources: {
    configurable: true,
    get(this: Room): Resource[] {
      return (this.TickCache.droppedResources ??= this.find(FIND_DROPPED_RESOURCES));
    },
  },
  Tombstones: {
    configurable: true,
    get(this: Room): Tombstone[] {
      return (this.TickCache.tombstones ??= this.find(FIND_TOMBSTONES));
    },
  },
  MyCreeps: {
    configurable: true,
    get(this: Room): Creep[] {
      return (this.TickCache.myCreeps ??= this.find(FIND_MY_CREEPS));
    },
  },
  ConstructionSites: {
    configurable: true,
    get(this: Room): ConstructionSite[] {
      let ret = [...this.MyConstructionSites];
      for (const claimed of this.WorkableClaimedRooms) ret = ret.concat(...claimed.MyConstructionSites);
      return ret;
    },
  },
  LinkReceivers: {
    configurable: true,
    get(this: Room): StructureLink[] {
      return (this.TickCache.linkReceivers ??= getLinks(this, 'Receivers'));
    },
  },
  LinkSenders: {
    configurable: true,
    get(this: Room): StructureLink[] {
      return (this.TickCache.linkSenders ??= getLinks(this, 'Senders'));
    },
  },
});

function getLinks(room: Room, groupName: 'Receivers' | 'Senders'): StructureLink[] {
  const links: StructureLink[] = [];
  for (const id of room.LinkGroups[groupName] ?? []) {
    const link = Game.getObjectById(id);
    if (!link || typeof link.isActive !== 'function') continue;
    links.push(link);
  }
  return links;
}
