import { DeserializeRoomPosition, Filters, SerializeRoomPosition, Sorts } from 'utils/Collections';
import { SerializeMovePath } from 'utils/Position';
import type { RoomPositionString } from 'types/position';

declare global {
  interface CreepMemory {
    stuckTicks?: Creep['StuckTicks'];
    lastPos?: RoomPositionString;
    lastRoom?: Room['name'] | null;
    successfulAvoidMoves?: Creep['SuccessfulAvoidMoves'];
    spawning?: Creep['spawning'];
    lifetimeIdle?: Creep['LifetimeIdle'];
    lifetimeStuck?: Creep['LifetimeStuck'];
    intendedToMove?: boolean;
  }

  interface Creep {
    readonly IsStuck: boolean;
    StuckTicks: number;
    SuccessfulAvoidMoves: number;
    LifetimeIdle: number;
    LifetimeStuck: number;
    LastPos: RoomPosition;
    LastRoom: Room['name'] | null;
    OnLastTickOfLife(): void;
    StartOfTick(): void;
    EndOfTick(): void;
  }
}

Object.defineProperties(Creep.prototype, {
  IsStuck: {
    configurable: true,
    get(this: Creep): boolean {
      return (this.TickCache.isStuck ??= false);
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
    get(this: Creep): Room['name'] | null {
      return (this.memory.lastRoom ??= null);
    },
    set(this: Creep, value: Room['name'] | null) {
      this.memory.lastRoom = value;
    },
  },
});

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
