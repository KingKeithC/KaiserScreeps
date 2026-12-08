import type { CreepTask } from 'types/tasks';
import type { Logger } from 'utils/Logger';
import type { MovePath } from 'types/position';
import { GetOrCreateCache, TickCacheBase } from 'utils/TickCache';

export const creepTickCacheKey = Symbol('creepTickCache');

export interface CreepTickCache extends TickCacheBase {
  containers?: StructureContainer[];
  droppedResources?: Resource[];
  tombstones?: Tombstone[];
  spawnsOrExtensions?: (StructureSpawn | StructureExtension)[];
  linkReceivers?: StructureLink[];
  usableStorage?: StructureStorage | null;
  linkSenders?: StructureLink[];
  towers?: StructureTower[];
  ownedCreeps?: Creep[];
  log?: Logger<Creep>;
  currentTask?: CreepTask | null;
  assignedRoom?: Room;
  movePath?: MovePath;
  // Memory already holds an unchanged path, so only a path set this tick is written back.
  movePathChanged: boolean;
  movedBetweenTicks: boolean;
  movedBetweenRooms: boolean;
  actedThisTick: boolean;
  jobsAvailable: boolean;
  isStuck: boolean;
  movementAttempted: boolean;
  blockMovement: boolean;
  tasksAttempted: number;
  // Tasks that finished this tick; reselecting one would repeat the same attempt.
  completedTasks: string[];
}

declare global {
  interface Creep {
    readonly TickCache: CreepTickCache;
  }
}

Object.defineProperties(Creep.prototype, {
  TickCache: {
    configurable: true,
    get(this: Creep): CreepTickCache {
      return GetOrCreateCache<CreepTickCache>(this, creepTickCacheKey, () => ({
        movedBetweenTicks: false,
        movedBetweenRooms: false,
        movePathChanged: false,
        isStuck: false,
        movementAttempted: false,
        actedThisTick: false,
        jobsAvailable: true,
        blockMovement: false,
        tasksAttempted: 0,
        completedTasks: [],
      }));
    },
  },
});
