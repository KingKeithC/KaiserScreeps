import type { CreepRole } from 'types/roles';
import { AdjacentTo } from 'utils/Position';

declare global {
  interface Creep {
    readonly NearbyContainers: StructureContainer[];
    readonly NearbyDroppedResources: Resource[];
    readonly NearbyTombstones: Tombstone[];
    readonly NearbySpawnsOrExtensions: (StructureSpawn | StructureExtension)[];
    readonly NearbyLinkReceivers: StructureLink[];
    readonly NearbyLinkSenders: StructureLink[];
    readonly NearbyTowers: StructureTower[];
    readonly NearbyMyCreeps: Creep[];
    readonly NearbyUsableStorage: StructureStorage | null;
    NearbyMyCreepsOfRole(roleName: CreepRole['roleName']): Creep[];
    NearbyMyCreepsOfRoleGroup(groupName: CreepRole['groupName']): Creep[];
  }
}

Object.defineProperties(Creep.prototype, {
  NearbyContainers: {
    configurable: true,
    get(this: Creep): StructureContainer[] {
      return (this.TickCache.containers ??= AdjacentTo(this.pos, this.room.Containers));
    },
  },
  NearbyDroppedResources: {
    configurable: true,
    get(this: Creep): Resource[] {
      return (this.TickCache.droppedResources ??= AdjacentTo(this.pos, this.room.DroppedResources));
    },
  },
  NearbyTombstones: {
    configurable: true,
    get(this: Creep): Tombstone[] {
      return (this.TickCache.tombstones ??= AdjacentTo(this.pos, this.room.Tombstones));
    },
  },
  NearbySpawnsOrExtensions: {
    configurable: true,
    get(this: Creep): (StructureSpawn | StructureExtension)[] {
      return (this.TickCache.spawnsOrExtensions ??= AdjacentTo(this.pos, this.room.SpawnsOrExtensions));
    },
  },
  NearbyLinkReceivers: {
    configurable: true,
    get(this: Creep): StructureLink[] {
      return (this.TickCache.linkReceivers ??= AdjacentTo(this.pos, this.AssignedRoom.LinkReceivers));
    },
  },
  NearbyLinkSenders: {
    configurable: true,
    get(this: Creep): StructureLink[] {
      return (this.TickCache.linkSenders ??= AdjacentTo(this.pos, this.AssignedRoom.LinkSenders));
    },
  },
  NearbyTowers: {
    configurable: true,
    get(this: Creep): StructureTower[] {
      return (this.TickCache.towers ??= AdjacentTo(this.pos, this.AssignedRoom.Towers));
    },
  },
  NearbyMyCreeps: {
    configurable: true,
    get(this: Creep): Creep[] {
      return (this.TickCache.myCreeps ??= AdjacentTo(this.pos, this.room.MyCreeps).filter(c => c.id !== this.id));
    },
  },
  NearbyMyCreepsOfRole: {
    configurable: true,
    value(this: Creep, roleName: CreepRole['roleName']): Creep[] {
      return this.NearbyMyCreeps.filter(creep => creep.role && creep.role.roleName === roleName);
    },
  },
  NearbyMyCreepsOfRoleGroup: {
    configurable: true,
    value(this: Creep, groupName: CreepRole['groupName']): Creep[] {
      return this.NearbyMyCreeps.filter(creep => creep.role && creep.role.groupName === groupName);
    },
  },
  NearbyUsableStorage: {
    configurable: true,
    get(this: Creep): StructureStorage | null {
      const state = this.TickCache;
      if (state.usableStorage !== undefined) return state.usableStorage;
      const storage = this.AssignedRoom.UsableStorage;
      return (state.usableStorage = storage !== null && this.pos.isNearTo(storage) ? storage : null);
    },
  },
});
