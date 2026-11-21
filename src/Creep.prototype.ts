import type { Colony } from 'Colony';
import { Colours, MAX_PATHABLE_COST, RoomPathCosts } from 'Data';
import { some } from 'lodash';
import { Miner } from 'roles/Miner';
import type { CreepRole } from 'roles/Role';
import { Mine, TargetTask, Transfer } from 'tasks';
import { CreepTask, DeserializeTask } from 'tasks/types';
import {
  DeserializeRoomPosition,
  Filters,
  MoveMode,
  MovePath,
  OK_MOVE_DONE,
  SerializeRoomPosition,
  Sorts,
} from 'utils/Collections';
import { FromEdgeIntoRoom as DirectionIntoRoomFromEdge, EdgeStoodOn, InvertDirection } from 'utils/CreepUtils';
import { Logger } from 'utils/Logger';

declare const global: { Colony: Colony };

const nearbyCacheKey = Symbol('nearbyCache');
const creepStateKey = Symbol('creepState');

interface NearbyCache {
  tick: number;
  containers?: StructureContainer[];
  droppedResources?: Resource[];
  tombstones?: Tombstone[];
  spawnsOrExtensions?: (StructureSpawn | StructureExtension)[];
  linkReceivers?: StructureLink[];
  linkSenders?: StructureLink[];
  towers?: StructureTower[];
  myCreeps?: Creep[];
}

// Per-tick scratch state; game objects are rebuilt each tick, so this never outlives one.
interface CreepState {
  tick: number;
  log?: Logger<Creep>;
  currentTask?: CreepTask | null;
  assignedRoom?: Room;
  movePaths?: Map<MoveMode, MovePath>;
  movedBetweenTicks: boolean;
  movedBetweenRooms: boolean;
  actedThisTick: boolean;
  jobsAvailable: boolean;
  blockMovement: boolean;
  tasksAttempted: number;
  // Tasks that finished this tick; reselecting one would repeat the same attempt.
  completedTasks: string[];
}

function nearbyCache(creep: Creep): NearbyCache {
  const cachedCreep = creep as Creep & { [nearbyCacheKey]?: NearbyCache };
  if (cachedCreep[nearbyCacheKey]?.tick !== Game.time) cachedCreep[nearbyCacheKey] = { tick: Game.time };
  return cachedCreep[nearbyCacheKey];
}

function creepState(creep: Creep): CreepState {
  const cachedCreep = creep as Creep & { [creepStateKey]?: CreepState };
  if (cachedCreep[creepStateKey]?.tick !== Game.time)
    cachedCreep[creepStateKey] = {
      tick: Game.time,
      movedBetweenTicks: false,
      movedBetweenRooms: false,
      actedThisTick: false,
      jobsAvailable: true,
      blockMovement: false,
      tasksAttempted: 0,
      completedTasks: [],
    };
  return cachedCreep[creepStateKey];
}

function restoreMovePath(path: MovePath): MovePath {
  const restorePosition = (position: RoomPosition): RoomPosition =>
    new RoomPosition(position.x, position.y, position.roomName);

  return {
    ...path,
    origin: restorePosition(path.origin),
    goal: restorePosition(path.goal),
    path: path.path.map(restorePosition),
  };
}

declare global {
  interface Creep {
    readonly colony: Colony;
    readonly log: Logger<Creep>;
    readonly role: CreepRole;
    currentTask: CreepTask | null;
    readonly NearbyContainers: StructureContainer[];
    readonly NearbyDroppedResources: Resource[];
    readonly NearbyTombstones: Tombstone[];
    readonly NearbySpawnsOrExtensions: (StructureSpawn | StructureExtension)[];
    readonly NearbyLinkReceivers: StructureLink[];
    readonly NearbyLinkSenders: StructureLink[];
    readonly NearbyTowers: StructureTower[];
    readonly NearbyMyCreeps: Creep[];
    readonly AssignedRoom: Room;
    readonly IsCarrying: boolean;
    readonly HasEnergy: boolean;
    readonly HasNonEnergy: boolean;
    readonly IsEmpty: boolean;
    readonly IsFull: boolean;
    readonly EnergyRatio: number;
    readonly MovePaths: Map<MoveMode, MovePath>;
    OwnedRoomPathCost: number;
    ClaimedRoomPathCost: number;
    AllyRoomPathCost: number;
    RivalRoomPathCost: number;
    NeutralRoomPathCost: number;
    HighwayRoomPathCost: number;
    NeverSeenRoomPathCost: number;
    InvaderRoomPathCost: number;
    MaxUnpathableStepsToClearPath: number;
    LifetimeIdle: number;
    LifetimeStuck: number;
    IntendedToMove: boolean;
    BlockMovement: boolean;
    LastPos: RoomPosition;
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
    HandleUnpathableRoomOrTarget(): void;
    ClearMovePath(pathName?: string): void;
    FindPath(target: RoomPosition, range: number, modeMode: MoveMode): MovePath | null;
    IsPathStillValid(path: MovePath): boolean;
    DrawPathInRoom(room: Room): void;
  }
}

const MAX_STUCK_TICKS = 2;
const MAX_AVOID_TICKS = 4;

Object.defineProperties(Creep.prototype, {
  colony: {
    configurable: true,
    get(): Colony {
      return global.Colony;
    },
  },
  log: {
    configurable: true,
    get(this: Creep): Logger<Creep> {
      const state = creepState(this);
      return (state.log ??= new Logger(this, { formatArgs: { '<creep>': this } }));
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
  currentTask: {
    configurable: true,
    get(this: Creep): CreepTask | null {
      const state = creepState(this);
      if (state.currentTask) return state.currentTask;
      try {
        return (state.currentTask = DeserializeTask(this.memory.currentTask));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.log.crit('Failed to deserialize task; clearing it.', { errorMessage: message });
        delete this.memory.currentTask;
        return (state.currentTask = null);
      }
    },
    set(this: Creep, value: CreepTask | null) {
      this.memory.currentTask = creepState(this).currentTask = value;
    },
  },
  NearbyContainers: {
    configurable: true,
    get(this: Creep): StructureContainer[] {
      return (nearbyCache(this).containers ??= this.room.Containers.filter(container => this.pos.isNearTo(container)));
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
      return (nearbyCache(this).spawnsOrExtensions ??= this.room.SpawnsOrExtensions.filter(structure =>
        this.pos.isNearTo(structure),
      ));
    },
  },
  NearbyLinkReceivers: {
    configurable: true,
    get(this: Creep): StructureLink[] {
      return (nearbyCache(this).linkReceivers ??= this.pos.findInRange(this.AssignedRoom.LinkReceivers, 1));
    },
  },
  NearbyLinkSenders: {
    configurable: true,
    get(this: Creep): StructureLink[] {
      return (nearbyCache(this).linkSenders ??= this.pos.findInRange(this.AssignedRoom.LinkSenders, 1));
    },
  },
  NearbyTowers: {
    configurable: true,
    get(this: Creep): StructureTower[] {
      return (nearbyCache(this).towers ??= this.pos.findInRange(this.AssignedRoom.Towers, 1));
    },
  },
  NearbyMyCreeps: {
    configurable: true,
    get(this: Creep): Creep[] {
      return (nearbyCache(this).myCreeps ??= this.pos.findInRange(FIND_MY_CREEPS, 1, {
        filter: c => c.id !== this.id,
      }));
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
  AssignedRoom: {
    configurable: true,
    get(this: Creep): Room {
      const state = creepState(this);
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
  EnergyRatio: {
    configurable: true,
    get(this: Creep): number {
      return this.UsedCapacity(RESOURCE_ENERGY) / this.store.getCapacity(RESOURCE_ENERGY);
    },
  },
  MovePaths: {
    configurable: true,
    get(this: Creep): Map<MoveMode, MovePath> {
      const existing = creepState(this).movePaths;
      if (existing) return existing;
      if (!this.memory.movePaths) return (creepState(this).movePaths = new Map<MoveMode, MovePath>());
      return (creepState(this).movePaths = new Map<MoveMode, MovePath>(
        Object.entries(this.memory.movePaths).map(
          ([mode, path]) => [mode as MoveMode, restoreMovePath(path as MovePath)] as [MoveMode, MovePath],
        ),
      ));
    },
  },
  OwnedRoomPathCost: {
    // Owned rooms should have the lowest cost.
    configurable: true,
    get(this: Creep): number {
      return (this.memory.ownedRoomPathCost ??= RoomPathCosts.Owned);
    },
    set(this: Creep, value: number) {
      this.memory.ownedRoomPathCost = value;
    },
  },
  ClaimedRoomPathCost: {
    // Claimed rooms should have a low cost, but higher than owned rooms.
    configurable: true,
    get(this: Creep): number {
      return (this.memory.claimedRoomPathCost ??= RoomPathCosts.Claimed);
    },
    set(this: Creep, value: number) {
      this.memory.claimedRoomPathCost = value;
    },
  },
  HighwayRoomPathCost: {
    // Highway rooms are next lowest in cost after owned rooms.
    configurable: true,
    get(this: Creep): number {
      return (this.memory.highwayRoomPathCost ??= RoomPathCosts.Highway);
    },
    set(this: Creep, value: number) {
      this.memory.highwayRoomPathCost = value;
    },
  },
  NeutralRoomPathCost: {
    // Neutral rooms have a moderate path cost.
    configurable: true,
    get(this: Creep): number {
      return (this.memory.neutralRoomPathCost ??= RoomPathCosts.Neutral);
    },
    set(this: Creep, value: number) {
      this.memory.neutralRoomPathCost = value;
    },
  },
  AllyRoomPathCost: {
    // Ally rooms are allowed, but a high cost.
    configurable: true,
    get(this: Creep): number {
      return (this.memory.allyRoomPathCost ??= RoomPathCosts.Ally);
    },
    set(this: Creep, value: number) {
      this.memory.allyRoomPathCost = value;
    },
  },
  RivalRoomPathCost: {
    // Creeps should not path into rival rooms.
    configurable: true,
    get(this: Creep): number {
      return (this.memory.rivalRoomPathCost ??= RoomPathCosts.Rival);
    },
    set(this: Creep, value: number) {
      this.memory.rivalRoomPathCost = value;
    },
  },
  NeverSeenRoomPathCost: {
    // Creeps should not path into unseen rooms.
    configurable: true,
    get(this: Creep): number {
      return (this.memory.neverSeenRoomPathCost ??= RoomPathCosts.NeverSeen);
    },
    set(this: Creep, value: number) {
      this.memory.neverSeenRoomPathCost = value;
    },
  },
  InvaderRoomPathCost: {
    // Invader rooms should have a very high cost.
    configurable: true,
    get(this: Creep): number {
      return (this.memory.invaderRoomPathCost ??= RoomPathCosts.Invader);
    },
    set(this: Creep, value: number) {
      this.memory.invaderRoomPathCost = value;
    },
  },
  MaxUnpathableStepsToClearPath: {
    configurable: true,
    get(this: Creep): number {
      return (this.memory.maxUnpathableStepsToClearPath ??= 3);
    },
    set(this: Creep, value: number) {
      this.memory.maxUnpathableStepsToClearPath = value;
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
  BlockMovement: {
    configurable: true,
    get(this: Creep): boolean {
      return creepState(this).blockMovement;
    },
    set(this: Creep, value: boolean) {
      creepState(this).blockMovement = value;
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
});

Creep.prototype.finishCurrentTask = function (this: Creep): void {
  const task = this.currentTask;
  if (!task) return;
  task.isCompleteFlag = true;
  this.currentTask = task;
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
  if (!(this.role instanceof Miner)) return false;
  if (this.currentTask?.action !== Mine.action) return false;
  return true;
};

Creep.prototype.IsInAssignedMiningPosition = function (this: Creep): boolean {
  if (!this.IsAMiningMiner()) return false;

  const miningTask = this.currentTask as Mine;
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
  const state = creepState(this);

  // Invoke callback if we just finished spawning
  if (this.memory.spawning ?? false) {
    this.memory.spawning = false;
    this.log.info('Ready for service.');
    if (this.role) this.role.OnSpawn(this);
  } else if (this.ticksToLive === 1) this.OnLastTickOfLife();

  // Update state based on last tick's expectations.
  state.movedBetweenTicks = !this.LastPos.isEqualTo(this.pos);
  if (state.movedBetweenTicks && this.room.name !== this.LastPos.roomName) state.movedBetweenRooms = true;
  if (this.IntendedToMove && !state.movedBetweenTicks) this.memory.lifetimeStuck = this.LifetimeStuck + 1;

  // Reset after using its value:
  this.IntendedToMove = false;
};

Creep.prototype.MoveCreep = function (
  this: Creep,
  target: RoomPosition | { pos: RoomPosition },
  opts?: MoveToOpts,
): ScreepsReturnCode | typeof OK_MOVE_DONE {
  const { movedBetweenTicks } = creepState(this);

  // Init move trackers
  this.memory.moveMode ??= 'long';
  this.memory.stuckTicks ??= 0;
  this.memory.successfulAvoidMoves ??= 0;

  const targetPos = target instanceof RoomPosition ? target : target.pos;

  // Target room may not be visible, so don't inspect anything more than what is in position object.

  const retreatPath = this.MovePaths.get(this.memory.moveMode);
  if (retreatPath?.reversing) {
    const directionIntoRoom = DirectionIntoRoomFromEdge(EdgeStoodOn(this.pos));
    const direction =
      this.LastPos.roomName === this.pos.roomName && !this.LastPos.isEqualTo(this.pos)
        ? this.pos.getDirectionTo(this.LastPos)
        : directionIntoRoom === null
          ? null
          : InvertDirection(directionIntoRoom);
    if (direction !== null) {
      const moveResult = this.move(direction);
      if (moveResult === OK) this.IntendedToMove = true;
      return moveResult;
    }
  }

  if (this.pos.roomName === targetPos.roomName && this.pos.getRangeTo(targetPos) <= (opts?.range ?? 1)) {
    this.log.debug('MoveCreep: arrived.');
    // Arrived / Base case
    // Reset to clean, long move mode
    this.memory.stuckTicks = 0;
    this.memory.successfulAvoidMoves = 0;
    this.memory.moveMode = 'long';
    return OK_MOVE_DONE;
  }

  // Increment counters
  if (this.memory.moveMode === 'avoidCreeps' && movedBetweenTicks) {
    this.memory.successfulAvoidMoves = (this.memory.successfulAvoidMoves ?? 0) + 1;
  } else if (this.memory.moveMode === 'long' && !movedBetweenTicks && this.fatigue === 0) {
    this.memory.stuckTicks = (this.memory.stuckTicks ?? 0) + 1;
  } else if (this.memory.stuckTicks && this.memory.moveMode === 'long' && movedBetweenTicks) {
    this.memory.stuckTicks = 0;
  }

  // Switch move mode
  if (this.memory.moveMode === 'long' && (this.memory.stuckTicks ?? 0) > MAX_STUCK_TICKS) {
    this.memory.moveMode = 'avoidCreeps';
    this.memory.stuckTicks = 0;
    this.memory.successfulAvoidMoves = 0;
  } else if (this.memory.moveMode === 'avoidCreeps' && (this.memory.successfulAvoidMoves ?? 0) >= MAX_AVOID_TICKS) {
    this.memory.moveMode = 'long';
    this.memory.stuckTicks = 0;
    this.memory.successfulAvoidMoves = 0;
  }

  const range = opts?.range ?? 1;

  // Get the path for our move
  let movePath: MovePath | undefined | null = this.MovePaths.get(this.memory.moveMode);
  if (!movePath) {
    // Find a new path
    movePath = this.FindPath(targetPos, range, this.memory.moveMode);
    if (!movePath) return ERR_NO_PATH;
  } else {
    // Validate an existing path
    if (!this.IsPathStillValid(movePath)) {
      movePath = this.FindPath(targetPos, range, this.memory.moveMode);
      if (!movePath) return ERR_NO_PATH;
    }
  }

  if (movePath.nextExit !== undefined && EdgeStoodOn(this.pos) === movePath.nextExit) {
    const direction = movePath.nextExit as unknown as DirectionConstant;
    const moveResult = this.move(direction);
    if (moveResult === OK) this.IntendedToMove = true;
    return moveResult;
  }

  return this.moveByPath(movePath.path);
};

Creep.prototype.EndOfTick = function (this: Creep): void {
  const state = creepState(this);
  this.LastPos = this.pos;

  // If we have the ability to heal and are injured or have injured allies nearby, do healing.
  if (this.getActiveBodyparts(HEAL) > 0) {
    // Heal nearby injured allies within a range of 3.
    const nearby = this.pos.findInRange(FIND_MY_CREEPS, 3, { filter: Filters.Damaged });
    if (nearby.length > 0) {
      const mostDamaged = nearby.sort(Sorts.StructureHitsRatioDesc).pop();
      if (mostDamaged) if (this.heal(mostDamaged) === OK) state.actedThisTick = true;
    }

    // If allies are ok and we haven't acted yet and are injured, heal ourselves.
    if (!state.actedThisTick && this.hits < this.hitsMax) {
      if (this.heal(this) === OK) state.actedThisTick = true;
    }
  }

  // If we didn't move and didn't act, and aren't tired, increment the idle counter
  if (!(this.fatigue > 0 || this.spawning || state.movedBetweenRooms || state.movedBetweenTicks || state.actedThisTick))
    this.memory.lifetimeIdle = this.LifetimeIdle + 1;

  // Write the cached move paths to memory
  if (state.movePaths && state.movePaths.size > 0) {
    this.memory.movePaths ??= {} as { [key in MoveMode]: MovePath };
    for (const [key, value] of state.movePaths.entries()) this.memory.movePaths[key] = value;
  }
};

function changeTask(creep: Creep, newTask = creep.role.SelectNextTask(creep)): CreepTask | null {
  const state = creepState(creep);
  if (newTask !== null && state.completedTasks.includes(newTask.toString())) {
    state.jobsAvailable = false;
    return null;
  }

  const oldTask = creep.currentTask;
  creep.currentTask = newTask;

  // Log the transition as long as it's not None -> None.
  if (!newTask && oldTask) creep.log.info('Task unassigned.', { oldTask });
  else if (newTask && !oldTask) creep.log.info('Task assigned.', { newTask });
  else if (oldTask?.action === Transfer.action && newTask?.action === Transfer.action) {
    // If both old and new tasks are Transfer actions, ignore logging the transition
  } else if (oldTask && newTask) creep.log.info('Task reassigned.', { oldTask, newTask });

  if (newTask)
    // If the transition ended with a new task, speak its action
    creep.say(newTask.action);
  else
    // If the transition was to nothing, set no jobs available
    // flag to prevent further task selecting
    state.jobsAvailable = false;

  return newTask;
}

function canStillAct(creep: Creep, maxAttempts: number): boolean {
  const state = creepState(creep);

  // Don't act if we know we won't find a new job
  if (!state.jobsAvailable) return false;

  // Don't act if we already enqueued a move
  if (creep.IntendedToMove) return false;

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
  }

  // If we have done less than the limit of tasks, then we're ok to keep trying
  return state.tasksAttempted <= maxAttempts;
}

function doTask(creep: Creep, currentTask: CreepTask | null): CreepTask | null {
  const state = creepState(creep);

  // Select new Task if no current one, or it's complete
  const task = currentTask === null || currentTask.isCompleteFlag ? changeTask(creep) : currentTask;

  // Early return for no task found
  if (task === null) {
    creep.say('🤷');
    return null;
  }

  const outcome = task.handleOutcome(creep, task.act(creep));
  state.tasksAttempted++;

  // Handle error / movement

  if (
    outcome === null ||
    outcome === undefined ||
    outcome.result === ERR_NOT_ENOUGH_ENERGY ||
    outcome.result === ERR_NOT_ENOUGH_RESOURCES
  ) {
    // Noop
  } else if (task.isCompleteFlag || outcome.result === OK) {
    // Update non-idle flag since we acted successfully
    state.actedThisTick = true;
  } else if (outcome.result === ERR_NOT_IN_RANGE && !state.blockMovement) {
    // We have to move
    const moveResult = creep.MoveCreep(outcome.target.pos, { range: outcome.range });
    if (moveResult === OK_MOVE_DONE) task.isCompleteFlag = true;
    else if (moveResult === OK) creep.IntendedToMove = true;
    else if (moveResult === ERR_NO_PATH)
      // If pathfinding failed, cancel the task
      task.isCompleteFlag = true;
    else if (moveResult !== ERR_TIRED)
      // Log unhandled move result
      creep.log.debug('DoTask follow-up move unhandled.', { moveResult, task, outcome, thisPos: creep.pos });
  } else {
    creep.log.debug('DoTask result was not ok and not a move.', { task, thisPos: creep.pos, outcome });
    task.isCompleteFlag = true;
  }

  if (task.isCompleteFlag) state.completedTasks.push(task.toString());
  return task;
}

Creep.prototype.DoTasks = function (this: Creep, maxAttempts = 5): void {
  for (let i = 0; i < maxAttempts; i++) {
    this.HandleUnpathableRoomOrTarget();
    if (!canStillAct(this, maxAttempts)) return;
    this.currentTask = doTask(this, this.currentTask);
  }
};

Creep.prototype.MoveIntoRoomIfOnEdge = function (this: Creep): void {
  if (this.IntendedToMove) return;
  const awayFromEdge = DirectionIntoRoomFromEdge(EdgeStoodOn(this.pos));
  if (!awayFromEdge) return;
  if (this.move(awayFromEdge) === OK) this.IntendedToMove = true;
};

Creep.prototype.HandleUnpathableRoomOrTarget = function (this: Creep): void {
  // Retreat along positions traversed on prior ticks before computing a new path.
  if (this.memory.moveMode) {
    const path = this.MovePaths.get(this.memory.moveMode);
    const roomCost = this.colony.RoomCostCallback(
      this.pos.roomName,
      this.OwnedRoomPathCost,
      this.ClaimedRoomPathCost,
      this.HighwayRoomPathCost,
      this.NeutralRoomPathCost,
      this.NeverSeenRoomPathCost,
      this.AllyRoomPathCost,
      this.RivalRoomPathCost,
      this.InvaderRoomPathCost,
    );
    let violatingSteps = 0;
    if (path?.reversing && roomCost <= MAX_PATHABLE_COST) {
      this.ClearMovePath(this.memory.moveMode);
    } else if (path?.reversing && roomCost > MAX_PATHABLE_COST) {
      path.origin = this.pos;
      path.time = Game.time;
      path.path = [];
      this.MovePaths.set(this.memory.moveMode, path);
      return;
    } else if (
      path &&
      roomCost > MAX_PATHABLE_COST &&
      (EdgeStoodOn(this.pos) !== null ||
        (violatingSteps = path.path.filter(step => step.roomName === this.pos.roomName).length) >
          this.MaxUnpathableStepsToClearPath)
    ) {
      this.log.warn('Creep is in an unpathable room, reversing path', {
        unpathableRoom: this.room.name,
        violatingSteps,
        StepsThroughUnpathableRoomsToDeletePaths: this.MaxUnpathableStepsToClearPath,
        OwnedRoomPathCost: this.OwnedRoomPathCost,
        ClaimedRoomPathCost: this.ClaimedRoomPathCost,
        HighwayRoomPathCost: this.HighwayRoomPathCost,
        NeutralRoomPathCost: this.NeutralRoomPathCost,
        NeverSeenRoomPathCost: this.NeverSeenRoomPathCost,
        AllyRoomPathCost: this.AllyRoomPathCost,
        RivalRoomPathCost: this.RivalRoomPathCost,
        InvaderRoomPathCost: this.InvaderRoomPathCost,
      });
      path.origin = this.pos;
      path.time = Game.time;
      path.path = [];
      path.reversing = true;
      this.MovePaths.set(this.memory.moveMode, path);
      return;
    }
  }

  // Cancel task if the target room is unpathable
  const task = this.currentTask;
  if (!task) return;
  if (!(task instanceof TargetTask)) return;
  if (
    this.colony.RoomCostCallback(
      task.targetRoomPosition.roomName,
      this.OwnedRoomPathCost,
      this.ClaimedRoomPathCost,
      this.HighwayRoomPathCost,
      this.NeutralRoomPathCost,
      this.NeverSeenRoomPathCost,
      this.AllyRoomPathCost,
      this.RivalRoomPathCost,
      this.InvaderRoomPathCost,
    ) > MAX_PATHABLE_COST
  ) {
    this.log.warn('Creep is targeting an unpathable room, cancelling task', {
      unpathableRoom: task.targetRoomPosition.roomName,
      OwnedRoomPathCost: this.OwnedRoomPathCost,
      ClaimedRoomPathCost: this.ClaimedRoomPathCost,
      HighwayRoomPathCost: this.HighwayRoomPathCost,
      NeutralRoomPathCost: this.NeutralRoomPathCost,
      NeverSeenRoomPathCost: this.NeverSeenRoomPathCost,
      AllyRoomPathCost: this.AllyRoomPathCost,
      RivalRoomPathCost: this.RivalRoomPathCost,
      InvaderRoomPathCost: this.InvaderRoomPathCost,
    });
    this.finishCurrentTask();
  }
};

Creep.prototype.DrawPathInRoom = function (this: Creep, room: Room): void {
  if (this.pos.roomName !== room.name) return;
  if (!this.memory.moveMode) return;
  const path = this.MovePaths.get(this.memory.moveMode);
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
      color: this.memory.moveMode === 'long' ? Colours.PATH_LONG : Colours.PATH_STUCK,
    });
  }
};

Creep.prototype.ClearMovePath = function (this: Creep, moveMode?: MoveMode): void {
  // eslint-disable-next-line no-underscore-dangle
  if (this.memory._move) delete this.memory._move;
  if (moveMode) {
    this.MovePaths.delete(moveMode);
    if (this.memory.movePaths) delete this.memory.movePaths[moveMode];
  } else {
    this.MovePaths.clear();
    if (this.memory.movePaths) delete this.memory.movePaths;
  }
};

Creep.prototype.FindPath = function (
  this: Creep,
  target: RoomPosition,
  range: number,
  modeMode: MoveMode,
): MovePath | null {
  this.MovePaths.delete(modeMode);

  const thisRoomCost = this.colony.RoomCostCallback(
    this.pos.roomName,
    this.OwnedRoomPathCost,
    this.HighwayRoomPathCost,
    this.NeutralRoomPathCost,
    this.NeverSeenRoomPathCost,
    this.AllyRoomPathCost,
    this.RivalRoomPathCost,
    this.InvaderRoomPathCost,
  );

  if (thisRoomCost > MAX_PATHABLE_COST) {
    if (this.LastPos.isEqualTo(this.pos)) return null;
    const escapePath: MovePath = {
      time: Game.time,
      moveMode: modeMode,
      goal: target,
      origin: this.pos,
      allowedRooms: [],
      range,
      path: [],
      reversing: true,
    };
    this.MovePaths.set(modeMode, escapePath);
    return escapePath;
  }

  const route = Game.map.findRoute(this.pos.roomName, target.roomName, {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    routeCallback: (toRoomName, _fromRoomName) =>
      this.colony.RoomCostCallback(
        toRoomName,
        this.OwnedRoomPathCost,
        this.HighwayRoomPathCost,
        this.NeutralRoomPathCost,
        this.NeverSeenRoomPathCost,
        this.AllyRoomPathCost,
        this.RivalRoomPathCost,
        this.InvaderRoomPathCost,
      ),
  });
  if (route === ERR_NO_PATH) return null;
  const allowedRooms = route.map(({ room }) => room);

  const ret: MovePath = {
    time: Game.time,
    moveMode: modeMode,
    goal: target,
    origin: this.pos,
    allowedRooms,
    range,
    path: [],
    nextExit: route[0]?.exit,
  };

  const routeStep = route[0];
  if (routeStep && EdgeStoodOn(this.pos) === routeStep.exit) {
    ret.path = [this.pos];
    this.MovePaths.set(modeMode, ret);
    return ret;
  }

  const goals = routeStep ? this.room.find(routeStep.exit).map(pos => ({ pos, range: 0 })) : [{ pos: target, range }];
  if (goals.length === 0) return null;

  const searchedPath = PathFinder.search(this.pos, goals, {
    maxOps: 10000,
    roomCallback: name => (name === this.pos.roomName ? this.colony.RoomCostMatrixGenerator(name) : false),
  });

  ret.path = searchedPath.path;

  if (ret.path.length === 0) return null;

  this.MovePaths.set(modeMode, ret);
  return ret;
};

const defaultPathTtl = (path: RoomPosition[]): number => path.length * 2;

Creep.prototype.IsPathStillValid = function (this: Creep, movePath: MovePath | null, pathTtl?: number): boolean {
  if (!movePath) return false;
  if (pathTtl === undefined) pathTtl = defaultPathTtl(movePath.path);
  if (Game.time - movePath.time > pathTtl) return false;
  return some(movePath.path, (pos: RoomPosition) => this.pos.isEqualTo(pos));
};

export {};
