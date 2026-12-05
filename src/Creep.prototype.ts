import type { Colony } from 'Colony';
import { Colours, DEFAULT_RANGE, MAX_PATHABLE_COST, RoomPathCosts } from 'Data';
import { flatten } from 'lodash';
import type { CreepRole } from 'roles/Role';
import { Mine, Transfer } from 'tasks';
import { CreepTask, DeserializeTask } from 'tasks/types';
import { DeserializeRoomPosition, Filters, SerializeRoomPosition, Sorts } from 'utils/Collections';
import { FromEdgeIntoRoom as DirectionIntoRoomFromEdge, EdgeStoodOn, EdgeStoodNextTo } from 'utils/CreepUtils';
import { Logger } from 'utils/Logger';
import { GetOrCreateCache, TickCacheBase } from 'utils/TickCache';
import {
  MoveMode,
  MovePath,
  OK_MOVE_DONE,
  DeserializeMovePath,
  SerializeMovePath,
  SerializePath,
  MoveGoals,
  MoveGoal,
} from 'utils/Position';

declare const global: { Colony: Colony };

const creepTickCacheKey = Symbol('creepTickCache');

interface CreepTickCache extends TickCacheBase {
  containers?: StructureContainer[];
  droppedResources?: Resource[];
  tombstones?: Tombstone[];
  spawnsOrExtensions?: (StructureSpawn | StructureExtension)[];
  linkReceivers?: StructureLink[];
  usableStorage?: StructureStorage | null;
  linkSenders?: StructureLink[];
  towers?: StructureTower[];
  myCreeps?: Creep[];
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

function roomPathCost(creep: Creep, roomName: string): number {
  return creep.colony.RoomCostCallback(
    roomName,
    creep.OwnedRoomPathCost,
    creep.ClaimedRoomPathCost,
    creep.HighwayRoomPathCost,
    creep.NeutralRoomPathCost,
    creep.NeverSeenRoomPathCost,
    creep.AllyRoomPathCost,
    creep.RivalRoomPathCost,
    creep.InvaderRoomPathCost,
  );
}

function isRoomPathable(creep: Creep, roomName: string): boolean {
  return roomPathCost(creep, roomName) <= MAX_PATHABLE_COST;
}

// Inline range check; cheaper than the engine's range calls for the short per-tick lists used here.
function adjacentTo<T extends _HasRoomPosition>(pos: RoomPosition, items: readonly T[]): T[] {
  return items.filter(
    ({ pos: p }) => p.roomName === pos.roomName && Math.abs(p.x - pos.x) <= 1 && Math.abs(p.y - pos.y) <= 1,
  );
}

declare global {
  interface Creep {
    readonly colony: Colony;
    readonly log: Logger<Creep>;
    readonly TickCache: CreepTickCache;
    readonly role: CreepRole;
    CurrentTask: CreepTask | null;
    readonly NearbyContainers: StructureContainer[];
    readonly NearbyDroppedResources: Resource[];
    readonly NearbyTombstones: Tombstone[];
    readonly NearbySpawnsOrExtensions: (StructureSpawn | StructureExtension)[];
    readonly NearbyLinkReceivers: StructureLink[];
    readonly NearbyLinkSenders: StructureLink[];
    readonly NearbyTowers: StructureTower[];
    readonly NearbyMyCreeps: Creep[];
    readonly NearbyUsableStorage: StructureStorage | null;
    readonly AssignedRoom: Room;
    readonly IsCarrying: boolean;
    readonly HasEnergy: boolean;
    readonly HasNonEnergy: boolean;
    readonly IsEmpty: boolean;
    readonly IsFull: boolean;
    readonly EnergyRatio: number;
    readonly IsStuck: boolean;
    MovePath: MovePath | null;
    MoveMode: MoveMode;
    StuckTicks: number;
    SuccessfulAvoidMoves: number;
    OwnedRoomPathCost: number;
    ClaimedRoomPathCost: number;
    AllyRoomPathCost: number;
    RivalRoomPathCost: number;
    NeutralRoomPathCost: number;
    HighwayRoomPathCost: number;
    NeverSeenRoomPathCost: number;
    InvaderRoomPathCost: number;
    LifetimeIdle: number;
    LifetimeStuck: number;
    BlockMovement: boolean;
    LastPos: RoomPosition;
    LastRoom: string | null;
    finishCurrentTask(): void;
    // `store` is the start-of-tick snapshot; these apply the transfers already registered this tick.
    UsedCapacity(resourceType?: ResourceConstant): number;
    FreeCapacity(resourceType?: ResourceConstant): number;
    NearbyMyCreepsOfRole(roleName: string): Creep[];
    NearbyMyCreepsOfRoleGroup(groupName: string): Creep[];
    IsAMiningMiner(): boolean;
    IsInAssignedMiningPosition(): boolean;
    StartOfTick(): void;
    EndOfTick(): void;
    OnLastTickOfLife(): void;
    // Returns OK_MOVE_DONE when in range; otherwise returns the moveTo result.
    MoveCreep(target: RoomPosition | { pos: RoomPosition }, opts?: MoveToOpts): ScreepsReturnCode | typeof OK_MOVE_DONE;
    DoTasks(maxAttempts?: number): void;
    MoveIntoRoomIfOnEdge(): void;
    /** The candidate that is cheapest to reach to within `range`, or null if none is reachable. */
    FindNearest<T extends _HasRoomPosition>(candidates: T[], range?: number): T | null;
    FindPath(goals: MoveGoals): [ReturnType<PathFinder['search']>, Room['name'][]];
    NewMovePath(goals: MoveGoals): MovePath | null;
    IsPathStillValid(path: MovePath | null, targetPos?: RoomPosition, maxTtl?: number): boolean;
    DrawPathInRoom(room: Room): void;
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
  colony: {
    configurable: true,
    get(): Colony {
      return global.Colony;
    },
  },
  log: {
    configurable: true,
    get(this: Creep): Logger<Creep> {
      return (this.TickCache.log ??= new Logger(this, { formatArgs: { '<creep>': this } }));
    },
  },
  role: {
    configurable: true,
    get(this: Creep): CreepRole {
      // It's a game breaking error to have no role
      if (!this.memory.role) throw new Error(`Creep ${this.name} has no role: ${this.memory.role}`);
      return this.colony.GetRole(this.memory.role);
    },
  },
  CurrentTask: {
    configurable: true,
    get(this: Creep): CreepTask | null {
      if (this.TickCache.currentTask) return this.TickCache.currentTask;
      try {
        return (this.TickCache.currentTask = DeserializeTask(this.memory.currentTask));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.log.crit('Failed to deserialize task; clearing it.', { errorMessage: message });
        this.memory.currentTask = undefined;
        return (this.TickCache.currentTask = null);
      }
    },
    set(this: Creep, value: CreepTask | null) {
      this.memory.currentTask = this.TickCache.currentTask = value;
    },
  },
  NearbyContainers: {
    configurable: true,
    get(this: Creep): StructureContainer[] {
      return (this.TickCache.containers ??= adjacentTo(this.pos, this.room.Containers));
    },
  },
  NearbyDroppedResources: {
    configurable: true,
    get(this: Creep): Resource[] {
      return (this.TickCache.droppedResources ??= adjacentTo(this.pos, this.room.DroppedResources));
    },
  },
  NearbyTombstones: {
    configurable: true,
    get(this: Creep): Tombstone[] {
      return (this.TickCache.tombstones ??= adjacentTo(this.pos, this.room.Tombstones));
    },
  },
  NearbySpawnsOrExtensions: {
    configurable: true,
    get(this: Creep): (StructureSpawn | StructureExtension)[] {
      return (this.TickCache.spawnsOrExtensions ??= adjacentTo(this.pos, this.room.SpawnsOrExtensions));
    },
  },
  NearbyLinkReceivers: {
    configurable: true,
    get(this: Creep): StructureLink[] {
      return (this.TickCache.linkReceivers ??= adjacentTo(this.pos, this.AssignedRoom.LinkReceivers));
    },
  },
  NearbyLinkSenders: {
    configurable: true,
    get(this: Creep): StructureLink[] {
      return (this.TickCache.linkSenders ??= adjacentTo(this.pos, this.AssignedRoom.LinkSenders));
    },
  },
  NearbyTowers: {
    configurable: true,
    get(this: Creep): StructureTower[] {
      return (this.TickCache.towers ??= adjacentTo(this.pos, this.AssignedRoom.Towers));
    },
  },
  NearbyMyCreeps: {
    configurable: true,
    get(this: Creep): Creep[] {
      return (this.TickCache.myCreeps ??= adjacentTo(this.pos, this.room.MyCreeps).filter(c => c.id !== this.id));
    },
  },
  NearbyMyCreepsOfRole: {
    configurable: true,
    value(this: Creep, roleName: string): Creep[] {
      return this.NearbyMyCreeps.filter(creep => creep.role && creep.role.roleName === roleName);
    },
  },
  NearbyMyCreepsOfRoleGroup: {
    configurable: true,
    value(this: Creep, groupName: string): Creep[] {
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
  AssignedRoom: {
    configurable: true,
    get(this: Creep): Room {
      const state = this.TickCache;
      if (state.assignedRoom) return state.assignedRoom;

      if (!this.memory.room) {
        this.log.crit('Creep has no assigned room.');
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        return null!;
      }
      let room: Room | undefined;
      for (const candidate of this.colony.MyRooms) {
        if (candidate.name === this.memory.room) {
          room = candidate;
          break;
        }
      }
      if (!room) {
        this.log.crit('Assigned room is not in the colony.', { assignedRoom: this.memory.room });
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        return null!;
      }
      return (state.assignedRoom = room);
    },
  },
  IsCarrying: {
    configurable: true,
    get(this: Creep): boolean {
      return this.UsedCapacity() > 0;
    },
  },
  HasEnergy: {
    configurable: true,
    get(this: Creep): boolean {
      return this.UsedCapacity(RESOURCE_ENERGY) > 0;
    },
  },
  HasNonEnergy: {
    configurable: true,
    get(this: Creep): boolean {
      return this.UsedCapacity() > this.UsedCapacity(RESOURCE_ENERGY);
    },
  },
  IsEmpty: {
    configurable: true,
    get(this: Creep): boolean {
      return this.UsedCapacity() === 0;
    },
  },
  IsFull: {
    configurable: true,
    get(this: Creep): boolean {
      return this.FreeCapacity() === 0;
    },
  },
  IsStuck: {
    configurable: true,
    get(this: Creep): boolean {
      return (this.TickCache.isStuck ??= false);
    },
  },
  EnergyRatio: {
    configurable: true,
    get(this: Creep): number {
      return this.UsedCapacity(RESOURCE_ENERGY) / this.store.getCapacity(RESOURCE_ENERGY);
    },
  },
  MoveMode: {
    configurable: true,
    get(this: Creep): MoveMode {
      return (this.memory.moveMode ??= 'long');
    },
    set(this: Creep, value: MoveMode) {
      this.memory.moveMode = value;
    },
  },
  MovePath: {
    configurable: true,
    get(this: Creep): MovePath | null {
      const existing = this.TickCache.movePath;
      if (existing) return existing;
      if (!this.memory.movePath) return null;
      const serializedPath = this.memory.movePath;
      if (
        !serializedPath ||
        typeof serializedPath !== 'object' ||
        typeof serializedPath.origin !== 'string' ||
        typeof serializedPath.goal !== 'string' ||
        typeof serializedPath.path !== 'string'
      ) {
        this.TickCache.movePath = undefined;
        this.memory.movePath = undefined;
        return null;
      }
      return (this.TickCache.movePath = DeserializeMovePath(serializedPath));
    },
    set(this: Creep, value: MovePath | null) {
      if (!value) {
        this.TickCache.movePath = undefined;
        this.memory.movePath = undefined;
        return null;
      }
      this.TickCache.movePathChanged = true;
      return (this.TickCache.movePath = value);
    },
  },
  StuckTicks: {
    configurable: true,
    get(this: Creep): number {
      return (this.memory.stuckTicks ??= 0);
    },
    set(this: Creep, value: number) {
      this.memory.stuckTicks = value;
    },
  },
  SuccessfulAvoidMoves: {
    configurable: true,
    get(this: Creep): number {
      return (this.memory.successfulAvoidMoves ??= 0);
    },
    set(this: Creep, value: number) {
      this.memory.successfulAvoidMoves = value;
    },
  },
  OwnedRoomPathCost: {
    // Owned rooms should have the lowest cost.
    configurable: true,
    get(this: Creep): number {
      return this.memory.ownedRoomPathCost ?? RoomPathCosts.Owned;
    },
    set(this: Creep, value: number) {
      this.memory.ownedRoomPathCost = value;
    },
  },
  ClaimedRoomPathCost: {
    // Claimed rooms should have a low cost, but higher than owned rooms.
    configurable: true,
    get(this: Creep): number {
      return this.memory.claimedRoomPathCost ?? RoomPathCosts.Claimed;
    },
    set(this: Creep, value: number) {
      this.memory.claimedRoomPathCost = value;
    },
  },
  HighwayRoomPathCost: {
    // Highway rooms are next lowest in cost after owned rooms.
    configurable: true,
    get(this: Creep): number {
      return this.memory.highwayRoomPathCost ?? RoomPathCosts.Highway;
    },
    set(this: Creep, value: number) {
      this.memory.highwayRoomPathCost = value;
    },
  },
  NeutralRoomPathCost: {
    // Neutral rooms have a moderate path cost.
    configurable: true,
    get(this: Creep): number {
      return this.memory.neutralRoomPathCost ?? RoomPathCosts.Neutral;
    },
    set(this: Creep, value: number) {
      this.memory.neutralRoomPathCost = value;
    },
  },
  AllyRoomPathCost: {
    // Ally rooms are allowed, but a high cost.
    configurable: true,
    get(this: Creep): number {
      return this.memory.allyRoomPathCost ?? RoomPathCosts.Ally;
    },
    set(this: Creep, value: number) {
      this.memory.allyRoomPathCost = value;
    },
  },
  RivalRoomPathCost: {
    // Creeps should not path into rival rooms.
    configurable: true,
    get(this: Creep): number {
      return this.memory.rivalRoomPathCost ?? RoomPathCosts.Rival;
    },
    set(this: Creep, value: number) {
      this.memory.rivalRoomPathCost = value;
    },
  },
  NeverSeenRoomPathCost: {
    // Creeps should not path into unseen rooms.
    configurable: true,
    get(this: Creep): number {
      return this.memory.neverSeenRoomPathCost ?? RoomPathCosts.NeverSeen;
    },
    set(this: Creep, value: number) {
      this.memory.neverSeenRoomPathCost = value;
    },
  },
  InvaderRoomPathCost: {
    // Invader rooms should have a very high cost.
    configurable: true,
    get(this: Creep): number {
      return this.memory.invaderRoomPathCost ?? RoomPathCosts.Invader;
    },
    set(this: Creep, value: number) {
      this.memory.invaderRoomPathCost = value;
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
  BlockMovement: {
    configurable: true,
    get(this: Creep): boolean {
      return this.TickCache.blockMovement;
    },
    set(this: Creep, value: boolean) {
      this.TickCache.blockMovement = value;
    },
  },
  LastPos: {
    configurable: true,
    get(this: Creep): RoomPosition {
      if (this.memory.lastPos === undefined) {
        this.memory.lastPos = SerializeRoomPosition(this.pos);
        return this.pos;
      }
      return DeserializeRoomPosition(this.memory.lastPos);
    },
    set(this: Creep, value: RoomPosition) {
      this.memory.lastPos = SerializeRoomPosition(value);
    },
  },
  LastRoom: {
    configurable: true,
    get(this: Creep): string | null {
      return (this.memory.lastRoom ??= null);
    },
    set(this: Creep, value: string | null) {
      this.memory.lastRoom = value;
    },
  },
});

Creep.prototype.finishCurrentTask = function (this: Creep): void {
  const task = this.CurrentTask;
  if (!task) return;
  task.isCompleteFlag = true;
  this.CurrentTask = task;
};

Creep.prototype.UsedCapacity = function (this: Creep, resourceType?: ResourceConstant): number {
  const ledger = this.colony.Logistics.ledger;
  const room = this.pos.roomName;
  const used = this.store.getUsedCapacity(resourceType) ?? 0;
  return Math.max(0, used + ledger.Inflow(room, this.id, resourceType) - ledger.Outflow(room, this.id, resourceType));
};

Creep.prototype.FreeCapacity = function (this: Creep, resourceType?: ResourceConstant): number {
  const ledger = this.colony.Logistics.ledger;
  const room = this.pos.roomName;
  const free = this.store.getFreeCapacity(resourceType) ?? 0;
  return Math.max(0, free - ledger.Inflow(room, this.id) + ledger.Outflow(room, this.id));
};

Creep.prototype.IsAMiningMiner = function (this: Creep): boolean {
  if (!Mine.isMiner(this)) return false;
  if (this.CurrentTask?.action !== Mine.action) return false;
  return true;
};

Creep.prototype.IsInAssignedMiningPosition = function (this: Creep): boolean {
  if (!this.IsAMiningMiner()) return false;

  const miningTask = this.CurrentTask as Mine;
  return miningTask.movementRange === 0 && SerializeRoomPosition(this.pos) === miningTask.miningPosition.pos;
};

Creep.prototype.OnLastTickOfLife = function (this: Creep): void {
  this.log.info('Creep reached its final tick.', {
    lifetimeIdle: this.LifetimeIdle,
    lifetimeStuck: this.LifetimeStuck,
  });
  this.say('☠️☠️☠️', true);
};

Creep.prototype.StartOfTick = function (this: Creep): void {
  if (this.spawning) return; // Ignore spawning creeps.
  const state = this.TickCache;

  // Invoke callback if we just finished spawning
  if (this.memory.spawning ?? false) {
    this.memory.spawning = false;
    this.log.info('Ready for service.');
    if (this.role) this.role.OnSpawn(this);
  } else if (this.ticksToLive === 1) this.OnLastTickOfLife();

  // Check if we moved
  const lastPos = this.LastPos;
  if (lastPos.isEqualTo(this.pos)) {
    // Didn't move
    state.movedBetweenTicks = false;
    state.movedBetweenRooms = false;
    state.isStuck = this.memory.intendedToMove === true && this.fatigue === 0;
  } else {
    // Moved
    state.movedBetweenTicks = true;
    state.movedBetweenRooms = lastPos.roomName !== this.pos.roomName;
    state.isStuck = false;
    if (state.movedBetweenRooms) this.LastRoom = lastPos.roomName;
  }

  // Increment/Decrement movement counters
  if (this.MoveMode === 'avoidCreeps') {
    if (state.movedBetweenTicks) this.SuccessfulAvoidMoves = this.SuccessfulAvoidMoves + 1;
  } else {
    if (state.isStuck) this.StuckTicks = this.StuckTicks + 1;
    else this.StuckTicks = Math.max(0, this.StuckTicks - 1);
  }

  // Switch move mode / reset move counters
  if (this.MoveMode === 'long' && this.StuckTicks > this.colony.MaxStuckTicks) {
    this.MoveMode = 'avoidCreeps';
    this.StuckTicks = 0;
    this.SuccessfulAvoidMoves = 0;
  } else if (this.MoveMode === 'avoidCreeps' && this.SuccessfulAvoidMoves >= this.colony.MaxAvoidTicks) {
    this.MoveMode = 'long';
    this.StuckTicks = 0;
    this.SuccessfulAvoidMoves = 0;
  }

  // Reset move intention for this tick
  // These should be set by creep.EndOfTick
  state.movementAttempted = false;
  this.memory.intendedToMove = false;
};

Creep.prototype.MoveCreep = function (
  this: Creep,
  target: RoomPosition | { pos: RoomPosition },
  opts?: MoveToOpts,
): ScreepsReturnCode | typeof OK_MOVE_DONE {
  const targetPos = target instanceof RoomPosition ? target : target.pos;
  const range = opts?.range ?? DEFAULT_RANGE;

  // Check for arrival
  if (this.pos.roomName === targetPos.roomName && this.pos.getRangeTo(targetPos) <= range) {
    this.log.debug('MoveCreep: arrived.');
    // Reset to clean move mode
    this.StuckTicks = 0;
    this.SuccessfulAvoidMoves = 0;
    this.MoveMode = 'long';
    return OK_MOVE_DONE;
  }

  // If tired, we can't move, so return
  if (this.fatigue > 0) return ERR_TIRED;

  // Handle unpathable rooms by moving towards the nearest exit if possible, ignoring normal pathfinding.
  if (!isRoomPathable(this, this.pos.roomName)) {
    const stoodEdge = EdgeStoodOn(this.pos);
    if (stoodEdge) {
      this.TickCache.movementAttempted = true;
      return OK; // Skip movement so we take the exit back.
    }

    const nextToEdge = EdgeStoodNextTo(this.pos);
    if (nextToEdge) {
      const exitPos = this.pos.findClosestByRange(nextToEdge);
      if (!exitPos) {
        this.log.warn('MoveCreep: could not find exit position next to edge.');
        return ERR_NO_PATH;
      }
    }
  }

  // Move is not complete

  // Pathfind
  if (
    !this.IsPathStillValid(this.MovePath, targetPos) &&
    (this.MovePath = this.NewMovePath({ pos: targetPos, range }))
  ) {
    // this.log.debug('MoveCreep: found a new path.', { movePath: SerializeMovePath(this.MovePath) });
  }

  // If we don't have a valid move path, return an error
  if (!this.MovePath) return ERR_NO_PATH;

  // Mark that we are attempting to move this tick
  this.TickCache.movementAttempted = true;

  // Execute the move along the path
  const result = this.moveByPath(this.MovePath.path);

  // If the moveByPath call returned ERR_NOT_FOUND, the path is no longer valid, so clear it.
  if (result === ERR_NOT_FOUND) this.MovePath = null;

  // Return the move result
  return result;
};

Creep.prototype.EndOfTick = function (this: Creep): void {
  const state = this.TickCache;
  this.LastPos = this.pos;

  // If we have the ability to heal and are injured or have injured allies nearby, do healing.
  if (!state.actedThisTick && this.getActiveBodyparts(HEAL) > 0) {
    // Heal nearby injured allies within a range of 3.
    const nearby = this.pos.findInRange(FIND_MY_CREEPS, 3, { filter: Filters.Damaged });
    if (nearby.length > 0) {
      const mostDamaged = nearby.sort(Sorts.StructureHitsRatioDesc).pop();
      if (mostDamaged) if (this.heal(mostDamaged) === OK) state.actedThisTick = true;
    }

    // If allies are ok and we still haven't acted yet
    // and we are injured, heal ourselves.
    if (!state.actedThisTick && this.hits < this.hitsMax) {
      if (this.heal(this) === OK) state.actedThisTick = true;
    }
  }

  // If we didn't move and didn't act, and aren't tired, increment the idle counter
  if (!(this.fatigue > 0 || this.spawning || state.movedBetweenRooms || state.movedBetweenTicks || state.actedThisTick))
    this.memory.lifetimeIdle = this.LifetimeIdle + 1;

  // Write the cached move paths to memory
  if (state.movePathChanged && state.movePath) this.memory.movePath = SerializeMovePath(state.movePath);

  // Record the move intent
  this.memory.intendedToMove = state.movementAttempted;
};

function changeTask(creep: Creep, newTask: CreepTask | null = null): CreepTask | null {
  newTask ??= creep.room.SelectRoomTask(creep);
  newTask ??= creep.AssignedRoom.SelectRoomTask(creep);
  newTask ??= creep.role.SelectNextTask(creep);

  const state = creep.TickCache;
  if (newTask !== null && state.completedTasks.includes(newTask.toString())) {
    creep.log.warn('Selected a task already completed this tick; dropping it.', { newTask });
    state.jobsAvailable = false;
    return null;
  }

  const oldTask = creep.CurrentTask;
  creep.CurrentTask = newTask;

  // Log the transition as long as it's not None -> None.
  if (!newTask && oldTask) creep.log.info('Task unassigned.', { oldTask });
  else if (newTask && !oldTask) creep.log.info('Task assigned.', { newTask });
  else if (oldTask?.action === Transfer.action && newTask?.action === Transfer.action) {
    // If both old and new tasks are Transfer actions, ignore logging the transition
  } else if (oldTask && newTask) creep.log.info('Task reassigned.', { oldTask, newTask });

  if (newTask) {
    // If the transition ended with a new task, speak its action
    creep.say(newTask.action);

    // And clear the move path since we have a new task
    creep.MovePath = null;
  } else
    // If the transition was to nothing, set no jobs available
    // flag to prevent further task selecting
    state.jobsAvailable = false;

  return newTask;
}

function canStillAct(creep: Creep, maxAttempts: number): boolean {
  const state = creep.TickCache;

  // Don't act if we know we won't find a new job
  if (!state.jobsAvailable) return false;

  // Don't act if we already enqueued a move
  if (state.movementAttempted) return false;

  // Don't act if we are running low on CPU,
  // So long as we've acted at least once
  if (state.tasksAttempted > 0) {
    if (Game.cpu.getUsed() > Game.cpu.tickLimit * creep.colony.CpuSkipRatio) {
      creep.log.warn('CPU Used too high, skipping further actions.', {
        bucket: Game.cpu.bucket,
        used: Game.cpu.getUsed(),
        tickLimit: Game.cpu.tickLimit,
        tasksAttempted: state.tasksAttempted,
      });
      return false;
    }

    // Can't act if already tried and we're stuck
    if (creep.IsStuck) return false;
  }

  // If we have done less than the limit of tasks, then we're ok to keep trying
  return state.tasksAttempted <= maxAttempts;
}

function doTask(creep: Creep, currentTask: CreepTask | null): CreepTask | null {
  const state = creep.TickCache;

  // Select new Task if no current one, or it's complete
  const task = currentTask === null || currentTask.isCompleteFlag ? changeTask(creep) : currentTask;

  // Early return for no task found
  if (task === null) {
    creep.say('🤷');
    return null;
  }

  const taskResult = task.handleOutcome(creep, task.act(creep));
  state.tasksAttempted++;

  // Handle error / movement

  if (
    taskResult === null ||
    taskResult === undefined ||
    taskResult.result === ERR_NOT_ENOUGH_ENERGY ||
    taskResult.result === ERR_NOT_ENOUGH_RESOURCES
  ) {
    // Noop
  } else if (task.isCompleteFlag || taskResult.result === OK) {
    // Update non-idle flag since we acted successfully
    state.actedThisTick = true;
    // Acting means we are in range, so any stored path is spent.
    if (creep.memory.movePath !== undefined) creep.MovePath = null;
  } else if (taskResult.result === ERR_NOT_IN_RANGE && !state.blockMovement) {
    // We have to move
    const moveResult = creep.MoveCreep(taskResult.target.pos, { range: taskResult.range });
    if (moveResult === ERR_NO_PATH) {
      creep.log.warn('Cancelled task due to no path.', { task, taskResult });
      task.isCompleteFlag = true;
    } else if (moveResult !== ERR_TIRED && moveResult !== OK && moveResult !== OK_MOVE_DONE) {
      creep.log.debug('Unhandled move result.', { moveResult, task, taskResult });
    }
  } else if (!state.blockMovement) {
    creep.log.debug('Task result was not ok and not a move.', { task, taskResult });
    task.isCompleteFlag = true;
  }

  // Record completed task if it is marked as complete
  if (task.isCompleteFlag) state.completedTasks.push(task.toString());

  // Return the task we just attempted
  return task;
}

Creep.prototype.DoTasks = function (this: Creep, maxAttempts = 5): void {
  for (let i = 0; i < maxAttempts; i++) {
    if (!canStillAct(this, maxAttempts)) return;
    const task = doTask(this, this.CurrentTask);
    this.CurrentTask = task;
    // Only a finished task chains into another; an unfinished one has already used this tick's intent.
    if (task !== null && !task.isCompleteFlag) return;
  }
};

Creep.prototype.MoveIntoRoomIfOnEdge = function (this: Creep): void {
  const state = this.TickCache;
  if (state.movementAttempted) return;
  const awayFromEdge = DirectionIntoRoomFromEdge(EdgeStoodOn(this.pos));
  if (!awayFromEdge) return;
  if (this.move(awayFromEdge) === OK) state.movementAttempted = true;
};

Creep.prototype.DrawPathInRoom = function (this: Creep, room: Room): void {
  if (this.pos.roomName !== room.name) return;
  const path = this.MovePath;
  if (!path) return;
  const standingPosIndex = path?.path.findIndex(p => p.isEqualTo(this.pos));
  if (standingPosIndex === -1) return;
  for (let i = standingPosIndex; i < path.path.length - 1; i++) {
    const curr = path.path[i];
    const next = path.path[i + 1];
    if (!curr || !next) continue;
    if (curr.roomName !== room.name) continue;
    if (next.roomName !== room.name) continue;
    room.visual.line(curr.x, curr.y, next.x, next.y, {
      color: this.MoveMode === 'long' ? Colours.PATH_LONG : Colours.PATH_STUCK,
    });
  }
};

Creep.prototype.FindNearest = function <T extends _HasRoomPosition>(
  this: Creep,
  candidates: T[],
  range = DEFAULT_RANGE,
): T | null {
  if (candidates.length === 0) return null;
  const [result] = this.FindPath(candidates.map(c => ({ pos: c.pos, range })));
  if (result.incomplete) return null;
  const end = result.path[result.path.length - 1] ?? this.pos;
  return candidates.find(c => c.pos.getRangeTo(end) <= range && c.pos.roomName === end.roomName) ?? null;
};

Creep.prototype.FindPath = function (
  this: Creep,
  goals: MoveGoals,
): [ReturnType<PathFinder['search']>, Room['name'][]] {
  const origin = this.pos;
  const goalList: MoveGoal[] =
    goals instanceof RoomPosition ? [{ pos: goals, range: DEFAULT_RANGE }] : flatten([goals]);
  const noPath = { path: [], ops: 0, cost: 0, incomplete: true };

  // With a single remote goal, restrict the search to the cheapest route of rooms.
  let routeRooms: string[] | undefined;
  if (goalList.length === 1 && goalList[0].pos.roomName !== origin.roomName) {
    const goalRoom = goalList[0].pos.roomName;
    const route = Game.map.findRoute(origin.roomName, goalRoom, {
      // eslint-disable-next-line @typescript-eslint/no-unused-vars
      routeCallback: (toRoomName, _fromRoomName) =>
        this.colony.RoomCostCallback(
          toRoomName,
          this.OwnedRoomPathCost,
          this.ClaimedRoomPathCost,
          this.HighwayRoomPathCost,
          this.NeutralRoomPathCost,
          this.NeverSeenRoomPathCost,
          this.AllyRoomPathCost,
          this.RivalRoomPathCost,
          this.InvaderRoomPathCost,
        ),
    });
    if (route === ERR_NO_PATH) return [noPath, []];
    routeRooms = [origin.roomName].concat(route.map(({ room }) => room));
    if (routeRooms.concat(goalRoom).some(roomName => !isRoomPathable(this, roomName))) return [noPath, []];
  }

  const allowedRooms: string[] = routeRooms ?? [];
  const path = PathFinder.search(origin, goals, {
    maxRooms: routeRooms?.length,
    plainCost: RoomPathCosts.PlainCost,
    swampCost: RoomPathCosts.SwampCost,
    maxCost: this.MoveMode === 'long' ? RoomPathCosts.MaxPathCostLong : RoomPathCosts.MaxPathCostAvoid,

    roomCallback: roomName => {
      if (routeRooms) {
        if (!routeRooms.includes(roomName)) return false;
      } else {
        if (!isRoomPathable(this, roomName)) return false;
        allowedRooms.push(roomName);
      }
      const visibleRoom = Game.rooms[roomName];
      if (!visibleRoom) {
        // Since the room is invisible, we can't tell where creeps are and
        // can't respect the value of `avoidCreeps`.
        const mem = Memory.rooms[roomName];
        return mem?.pathfindingCostMatrix !== undefined
          ? PathFinder.CostMatrix.deserialize(mem.pathfindingCostMatrix)
          : new PathFinder.CostMatrix();
      }
      return this.MoveMode === 'long' ? visibleRoom.StructuresCostMatrix : visibleRoom.CreepsCostMatrix;
    },
  });

  return [path, allowedRooms];
};

Creep.prototype.NewMovePath = function (this: Creep, goals: MoveGoals): MovePath | null {
  const [pathFindingResult, allowedRooms] = this.FindPath(goals);

  if (pathFindingResult.path.length === 0) return null;
  const goal = pathFindingResult.path[pathFindingResult.path.length - 1];
  const goalList: MoveGoal[] =
    goals instanceof RoomPosition ? [{ pos: goals, range: DEFAULT_RANGE }] : flatten([goals]);
  const reached = goalList.find(g => g.pos.roomName === goal.roomName && g.pos.getRangeTo(goal) <= g.range);

  return {
    time: Game.time,
    origin: this.pos,
    goal: reached?.pos ?? goal,
    range: reached?.range ?? DEFAULT_RANGE,
    moveMode: this.MoveMode,
    allowedRooms,
    // At this point path contains at least one position we need to moveTo,
    // but that doesn't include the origin, so prepend it here
    path: [this.pos].concat(pathFindingResult.path),
  };
};

const defaultPathTtl = (path: RoomPosition[]): number => path.length * 2;

Creep.prototype.IsPathStillValid = function (
  this: Creep,
  movePath: MovePath | null,
  targetPos?: RoomPosition,
  maxTtl?: number,
): boolean {
  if (!movePath) return false;

  // If the path has expired based on its TTL, it's no longer valid.
  if (maxTtl === undefined) maxTtl = defaultPathTtl(movePath.path);
  if (Game.time - movePath.time > maxTtl) {
    this.log.debug('Path has expired based on TTL', { movePath: SerializeMovePath(movePath), maxTtl });
    return false;
  }

  // If the targetPos is not reachable via the current path, the path is no longer valid.
  // if (targetPos) {
  //   const closestPathStepToTarget = movePath.path.reduce(
  //     (closest, step) => {
  //       const dist = step.getRangeTo(targetPos);
  //       if (closest === null || dist < closest.dist) return { step, dist };
  //       return closest;
  //     },
  //     null as { step: RoomPosition; dist: number } | null,
  //   );

  //   if (!closestPathStepToTarget || closestPathStepToTarget.dist > movePath.range) {
  //     // this.log.debug('Path no longer leads to target.', { movePath: SerializeMovePath(movePath), targetPos });
  //     return false;
  //   }
  // }

  // If the move mode changed from long to avoid, then the path is no longer valid.
  if (movePath.moveMode !== this.MoveMode)
    if (movePath.moveMode === 'long') {
      this.log.debug('Path move mode changed from long to avoid', {
        movePath: SerializeMovePath(movePath),
        currentMoveMode: this.MoveMode,
      });
      return false;
    } else {
      // this.log.debug('Path move mode changed from avoid to long', {
      //   movePath: SerializeMovePath(movePath),
      //   currentMoveMode: this.MoveMode,
      // });
    }

  // If we are no longer on the path, the path is no longer valid.
  const { x, y, roomName } = this.pos;
  const stepIndex = movePath.path.findIndex(pos => pos.x === x && pos.y === y && pos.roomName === roomName);
  if (stepIndex === -1) {
    this.log.debug('Creep position is no longer on path', { movePath: SerializeMovePath(movePath) });
    return false;
  }

  // If there are no remaining positions on the path after the current position, the path is no longer valid.
  if (stepIndex === movePath.path.length - 1) {
    // this.log.debug('No remaining path to follow', { movePath: SerializeMovePath(movePath) });
    return false;
  }

  // If the remainder of the path goes through any rooms that are now unpathable, it's no longer valid.
  // A path crosses each room once, so comparing with the previous step skips repeats.
  let previousRoomName: string | undefined;
  for (let i = stepIndex + 1; i < movePath.path.length; i++) {
    const stepRoomName = movePath.path[i].roomName;
    if (stepRoomName === previousRoomName) continue;
    previousRoomName = stepRoomName;
    if (isRoomPathable(this, stepRoomName)) continue;
    this.log.debug('Remaining path goes through rooms that are no longer pathable', {
      movePath: SerializeMovePath(movePath),
      remainingPath: SerializePath(movePath.path.slice(stepIndex + 1)),
      unpathableRoom: stepRoomName,
    });
    return false;
  }

  // Looks good to go still!
  return true;
};

export {};
