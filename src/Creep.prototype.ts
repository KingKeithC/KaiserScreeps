import { Filters } from 'utils/Collections';

const nearbyCacheKey = Symbol('nearbyCache');

interface NearbyCache {
  tick: number;
  containers?: StructureContainer[];
  droppedResources?: Resource[];
  tombstones?: Tombstone[];
  spawnsOrExtensions?: (StructureSpawn | StructureExtension)[];
}

function nearbyCache(creep: Creep): NearbyCache {
  const cachedCreep = creep as Creep & { [nearbyCacheKey]?: NearbyCache };
  if (cachedCreep[nearbyCacheKey]?.tick !== Game.time) cachedCreep[nearbyCacheKey] = { tick: Game.time };
  return cachedCreep[nearbyCacheKey];
}

declare global {
  interface Creep {
    readonly NearbyContainers: StructureContainer[];
    readonly NearbyDroppedResources: Resource[];
    readonly NearbyTombstones: Tombstone[];
    readonly NearbySpawnsOrExtensions: (StructureSpawn | StructureExtension)[];
    LifetimeIdle: number;
    LifetimeStuck: number;
    IntendedToMove: boolean;
  }
}

Object.defineProperties(Creep.prototype, {
  NearbyContainers: {
    configurable: true,
    get(this: Creep): StructureContainer[] {
      return (nearbyCache(this).containers ??= this.pos
        .findInRange(FIND_STRUCTURES, 1)
        .filter(Filters.StructureContainer));
    },
  },
  NearbyDroppedResources: {
    configurable: true,
    get(this: Creep): Resource[] {
      return (nearbyCache(this).droppedResources ??= this.pos.findInRange(FIND_DROPPED_RESOURCES, 1));
    },
  },
  NearbyTombstones: {
    configurable: true,
    get(this: Creep): Tombstone[] {
      return (nearbyCache(this).tombstones ??= this.pos.findInRange(FIND_TOMBSTONES, 1));
    },
  },
  NearbySpawnsOrExtensions: {
    configurable: true,
    get(this: Creep): (StructureSpawn | StructureExtension)[] {
      return (nearbyCache(this).spawnsOrExtensions ??= this.pos.findInRange(FIND_MY_STRUCTURES, 1, {
        filter: Filters.StructureSpawnOrExtension,
      }));
    },
  },
  LifetimeIdle: {
    configurable: true,
    get(this: Creep): number {
      if (!this.my) throw new Error('LifetimeIdle is only available for owned creeps.');
      return (this.memory.lifetimeIdle ??= 0);
    },
  },
  LifetimeStuck: {
    configurable: true,
    get(this: Creep): number {
      if (!this.my) throw new Error('LifetimeStuck is only available for owned creeps.');
      return (this.memory.lifetimeStuck ??= 0);
    },
  },
  IntendedToMove: {
    configurable: true,
    get(this: Creep): boolean {
      if (!this.my) throw new Error('IntendedToMove is only available for owned creeps.');
      return (this.memory.intendedToMove ??= false);
    },
    set(this: Creep, value: boolean) {
      if (!this.my) throw new Error('IntendedToMove is only available for owned creeps.');
      this.memory.intendedToMove = value;
    },
  },
});

export {};
