import type { Colony } from 'Colony';
import { Colours, MAX_PATHABLE_COST, RoomPathCosts } from 'Data';
import { some } from 'lodash';
import { Miner } from 'roles/Miner';
import type { CreepRole } from 'roles/Role';
import { Mine, Transfer } from 'tasks';
import { CreepTask, DeserializeTask } from 'tasks/types';
import { DeserializeRoomPosition, Filters, SerializeRoomPosition, Sorts } from 'utils/Collections';
import { FromEdgeIntoRoom as DirectionIntoRoomFromEdge, EdgeStoodOn } from 'utils/CreepUtils';
import { Logger } from 'utils/Logger';
import {
  MoveMode,
  MovePath,
  OK_MOVE_DONE,
  DeserializeMovePath,
  SerializedMovePath,
  SerializeMovePath,
} from 'utils/Position';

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
  usableStorage?: StructureStorage | null;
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
  isStuck: boolean;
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
      isStuck: false,
      actedThisTick: false,
      jobsAvailable: true,
      blockMovement: false,
      tasksAttempted: 0,
      completedTasks: [],
    };
  return cachedCreep[creepStateKey];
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
    readonly NearbyUsableStorage: StructureStorage | null;
    readonly AssignedRoom: Room;
    readonly IsCarrying: boolean;
    readonly HasEnergy: boolean;
    readonly HasNonEnergy: boolean;
    readonly IsEmpty: boolean;
    readonly IsFull: boolean;
    readonly EnergyRatio: number;
    readonly MovePaths: Map<MoveMode, MovePath>;
    readonly IsStuck: boolean;
    CurrentPath: MovePath | null;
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
    MaxUnpathableStepsToClearPath: number;
    LifetimeIdle: number;
    LifetimeStuck: number;
    IntendedToMove: boolean;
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
  NearbyUsableStorage: {
    configurable: true,
    get(this: Creep): StructureStorage | null {
      return (nearbyCache(this).usableStorage ??=
        this.AssignedRoom.UsableStorage && this.pos.isNearTo(this.AssignedRoom.UsableStorage)
          ? this.AssignedRoom.UsableStorage
          : null);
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
  IsStuck: {
    configurable: true,
    get(this: Creep): boolean {
      return (creepState(this).isStuck ??= false);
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
      const serializedPaths = this.memory.movePaths;
      const restoredPaths: [MoveMode, MovePath][] = [];
      for (const [mode, path] of Object.entries(serializedPaths)) {
        if (
          !path ||
          typeof path !== 'object' ||
          typeof path.origin !== 'string' ||
          typeof path.goal !== 'string' ||
          typeof path.path !== 'string'
        ) {
          delete serializedPaths[mode as MoveMode];
          continue;
        }
        restoredPaths.push([mode as MoveMode, DeserializeMovePath(path)]);
      }
      return (creepState(this).movePaths = new Map<MoveMode, MovePath>(restoredPaths));
    },
  },
  CurrentPath: {
    configurable: true,
    get(this: Creep): MovePath | null {
      const existingPath = this.MovePaths.get(this.MoveMode);
      return existingPath ?? null;
    },
    set(this: Creep, value: MovePath | null) {
      if (value) {
        this.MovePaths.set(value.moveMode, value);
        this.MoveMode = value.moveMode;
      } else {
        this.MovePaths.delete(this.MoveMode);
      }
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
  if (state.movedBetweenTicks && this.room.name !== this.LastPos.roomName) {
    this.LastRoom = this.LastPos.roomName;
    state.movedBetweenRooms = true;
  }

  // Check if the creep intended to move last tick, but didn't actually move, marking it as stuck if so.
  if (this.IntendedToMove && !state.movedBetweenTicks) {
    this.memory.lifetimeStuck = (this.LifetimeStuck ?? 0) + 1;
    state.isStuck = true;
  }

  // Reset move intention for this tick
  this.IntendedToMove = false;
};

Creep.prototype.MoveCreep = function (
  this: Creep,
  target: RoomPosition | { pos: RoomPosition },
  opts?: MoveToOpts,
): ScreepsReturnCode | typeof OK_MOVE_DONE {
  const { isStuck } = creepState(this);
  const targetPos = target instanceof RoomPosition ? target : target.pos;
  const range = opts?.range ?? 1;

  // Check for arrival
  if (this.pos.roomName === targetPos.roomName && this.pos.getRangeTo(targetPos) <= range) {
    this.log.debug('MoveCreep: arrived.');
    // Reset to clean move mode
    this.StuckTicks = 0;
    this.SuccessfulAvoidMoves = 0;
    this.MoveMode = 'long';
    return OK_MOVE_DONE;
  }

  if (this.CurrentPath?.reversed) {
    if (this.pos.roomName === this.CurrentPath.goal.roomName) this.CurrentPath = null;
    else {
      if (this.fatigue > 0) return ERR_TIRED;
      return this.moveByPath([this.CurrentPath.origin, ...this.CurrentPath.path]);
    }
  }

  // Move is not complete

  // Increment counters
  if (this.MoveMode === 'avoidCreeps' && !isStuck) {
    this.SuccessfulAvoidMoves = this.SuccessfulAvoidMoves + 1;
  } else if (this.MoveMode === 'long' && isStuck && this.fatigue === 0) {
    this.StuckTicks = this.StuckTicks + 1;
  } else if (this.StuckTicks > 0 && this.MoveMode === 'long' && !isStuck) {
    this.StuckTicks = 0;
  }

  // Switch move mode
  if (this.MoveMode === 'long' && this.StuckTicks > MAX_STUCK_TICKS) {
    this.MoveMode = 'avoidCreeps';
    this.StuckTicks = 0;
    this.SuccessfulAvoidMoves = 0;
  } else if (this.MoveMode === 'avoidCreeps' && this.SuccessfulAvoidMoves >= MAX_AVOID_TICKS) {
    this.MoveMode = 'long';
    this.StuckTicks = 0;
    this.SuccessfulAvoidMoves = 0;
  }

  // Pathfind
  if (!this.CurrentPath) {
    if (EdgeStoodOn(this.pos) !== null && !isRoomPathable(this, this.pos.roomName)) return OK;
    this.log.debug('MoveCreep: finding a new path...', { targetPos, range, moveMode: this.MoveMode });
    this.CurrentPath = this.FindPath(targetPos, range, this.MoveMode);
    if (!this.CurrentPath) return ERR_NO_PATH;
  } else if (!this.IsPathStillValid(this.CurrentPath)) {
    if (EdgeStoodOn(this.pos) !== null && !isRoomPathable(this, this.pos.roomName)) {
      this.log.debug('MoveCreep: path invalid in unpathable room, pausing at edge before retreat', {
        targetPos,
        range,
        moveMode: this.MoveMode,
      });
      const currentPathIndex = this.CurrentPath.path.findIndex(position => position.isEqualTo(this.pos));
      const previousPositions = currentPathIndex < 0 ? [] : this.CurrentPath.path.slice(0, currentPathIndex).reverse();
      previousPositions.push(this.CurrentPath.origin);

      const safePositionIndex = previousPositions.findIndex(position => isRoomPathable(this, position.roomName));
      if (safePositionIndex < 0) return ERR_NO_PATH;

      const retreatPositions = previousPositions.slice(0, safePositionIndex + 1);
      this.CurrentPath = {
        ...this.CurrentPath,
        origin: this.pos,
        goal: retreatPositions[safePositionIndex],
        path: retreatPositions,
        time: Game.time,
        range: 0,
        allowedRooms: Array.from(new Set([this.pos.roomName, ...retreatPositions.map(position => position.roomName)])),
        reversed: true,
      };
      return OK;
    } else if (this.pos.roomName === this.CurrentPath.origin.roomName) {
      this.log.debug('MoveCreep: path no longer valid, able to find new path', {
        targetPos,
        range,
        moveMode: this.MoveMode,
      });
      this.CurrentPath = this.FindPath(targetPos, range, this.MoveMode);
      if (!this.CurrentPath) return ERR_NO_PATH;
    } else if (EdgeStoodOn(this.pos) !== null && this.pos.roomName !== this.CurrentPath.origin.roomName) {
      this.log.debug('MoveCreep: path no longer valid, not in origin but on edge, finding a new path', {
        targetPos,
        range,
        moveMode: this.MoveMode,
      });
      this.CurrentPath = this.FindPath(targetPos, range, this.MoveMode);
      if (!this.CurrentPath) return ERR_NO_PATH;
    } else if (this.pos.roomName !== this.CurrentPath.origin.roomName) {
      this.log.info('MoveCreep: path no longer valid, not on edge, returning to origin', {
        targetPos,
        range,
        moveMode: this.MoveMode,
      });
      this.CurrentPath = this.FindPath(new RoomPosition(25, 25, this.CurrentPath.origin.roomName), 20, this.MoveMode);
      if (!this.CurrentPath) return ERR_NO_PATH;
    }
  }

  const pathEnd = this.CurrentPath.path[this.CurrentPath.path.length - 1];
  if (
    pathEnd?.isEqualTo(this.pos) &&
    (this.pos.roomName !== targetPos.roomName || this.pos.getRangeTo(targetPos) > range)
  ) {
    this.log.debug('MoveCreep: reached the end of a partial path, finding a continuation', {
      targetPos,
      range,
      currentPath: this.CurrentPath,
    });
    this.CurrentPath = this.FindPath(targetPos, range, this.MoveMode);
    if (!this.CurrentPath) return ERR_NO_PATH;
  }

  // If tired, we can't move, so return
  if (this.fatigue > 0) return ERR_TIRED;

  // Execute the move along the path
  const result = this.moveByPath([this.CurrentPath.origin, ...this.CurrentPath.path]);
  return result;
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
  this.memory.movePaths ??= {} as { [key in MoveMode]: SerializedMovePath };
  // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
  this.MovePaths.forEach((path, mode) => (this.memory.movePaths![mode] = SerializeMovePath(path)));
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
    if (moveResult === OK_MOVE_DONE) {
      creep.log.debug('Move completed successfully.', { task, outcome });
      task.isCompleteFlag = true;
    } else if (moveResult === OK) {
      creep.IntendedToMove = true;
    } else if (moveResult === ERR_NO_PATH) {
      creep.log.debug('No path found for move.', { task, outcome });
      task.isCompleteFlag = true;
    } else if (moveResult !== ERR_TIRED) {
      creep.log.debug('Unhandled move result.', { moveResult, task, outcome });
    }
  } else {
    creep.log.debug('DoTask result was not ok and not a move.', { task, thisPos: creep.pos, outcome });
    task.isCompleteFlag = true;
  }

  if (task.isCompleteFlag) state.completedTasks.push(task.toString());
  return task;
}

Creep.prototype.DoTasks = function (this: Creep, maxAttempts = 5): void {
  for (let i = 0; i < maxAttempts; i++) {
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
  moveMode: MoveMode,
): MovePath | null {
  const ret: MovePath = {
    time: Game.time,
    goal: target,
    origin: this.pos,
    moveMode,
    range,

    // To be filled out later
    allowedRooms: [],
    path: [],
  };

  // Either the invalid path was not provided, or we successfully made it back to the
  // origin room so we can now attempt to find a new path.

  const route = Game.map.findRoute(ret.origin.roomName, ret.goal.roomName, {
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
  if (route === ERR_NO_PATH) return null;
  ret.allowedRooms = [ret.origin.roomName].concat(route.map(({ room }) => room));
  if (ret.allowedRooms.concat(ret.goal.roomName).some(roomName => !isRoomPathable(this, roomName))) return null;

  ret.path = PathFinder.search(
    ret.origin,
    { pos: ret.goal, range: ret.range > 1 ? ret.range - 1 : ret.range },
    {
      maxRooms: ret.allowedRooms.length,
      plainCost: moveMode === 'long' ? RoomPathCosts.SwampCost : RoomPathCosts.PlainCost,
      swampCost: RoomPathCosts.SwampCost,

      roomCallback: name => {
        if (!ret.allowedRooms.includes(name)) return false;
        const visibleRoom = Game.rooms[name];
        if (!visibleRoom) {
          // Check for saved structre matrix in memory.
          // Since the room is invisible, we can't tell where creeps are and
          // can't respect the value of `avoidCreeps`.
          const mem = Memory.rooms[name];
          return mem?.pathfindingCostMatrix !== undefined
            ? PathFinder.CostMatrix.deserialize(mem.pathfindingCostMatrix)
            : new PathFinder.CostMatrix();
        }
        return moveMode === 'long' ? visibleRoom.StructuresCostMatrix : visibleRoom.CreepsCostMatrix;
      },
    },
  ).path;

  if (ret.path.length === 0) return null;
  if (ret.path.some(position => !ret.allowedRooms.includes(position.roomName))) return null;
  return ret;
};

const defaultPathTtl = (path: RoomPosition[]): number => path.length * 2;

Creep.prototype.IsPathStillValid = function (this: Creep, movePath: MovePath | null, pathTtl?: number): boolean {
  if (!movePath) return false;
  if (movePath.path.length === 0) return false;
  if (pathTtl === undefined) pathTtl = defaultPathTtl(movePath.path);
  if (Game.time - movePath.time > pathTtl) return false;

  // If the path goes through any rooms that are now too costly, it's no longer valid.
  if (some(movePath.allowedRooms.concat(movePath.goal.roomName), (roomName: string) => !isRoomPathable(this, roomName)))
    return false;

  // The path is still valid if the creep is currently on any position in the path.
  if (this.pos.isEqualTo(movePath.origin) || some(movePath.path, (pos: RoomPosition) => this.pos.isEqualTo(pos)))
    return true;
  this.log.debug('Creep position is no longer on path', { creepPos: this.pos, path: movePath.path });
  return false;
};

export {};
