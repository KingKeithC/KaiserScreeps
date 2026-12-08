import { flatten, some } from 'lodash';
import { DEFAULT_RANGE, MAX_PATHABLE_COST, RoomPathCosts } from 'Data';
import type { MoveCreepOpts, MoveGoal, MoveMode, MovePath, SerializedMovePath, SerializedPath } from 'types/position';
import { EdgeStoodNextTo, EdgeStoodOn, FromEdgeIntoRoom as DirectionIntoRoomFromEdge } from 'utils/CreepUtils';
import { DeserializeMovePath, OK_MOVE_DONE, SerializeMovePath, SerializePath } from 'utils/Position';
import type { CreepRoleBase } from 'roles/Role';

declare global {
  interface CreepMemory {
    moveMode?: MoveMode;
    movePath?: SerializedMovePath;
    enableSwitchMoveMode?: boolean;
    _move?: {
      dest: { x: RoomPosition['x']; y: RoomPosition['y']; room: Room['name'] };
      time: Game['time'];
      path: SerializedPath;
      room: Room['name'];
    };
  }

  interface Creep {
    MovePath: MovePath | null;
    MoveMode: MoveMode;
    // Returns OK_MOVE_DONE when in range; otherwise returns the moveTo result.
    MoveCreep(
      target: RoomPosition | { pos: RoomPosition },
      opts?: MoveCreepOpts,
    ): ScreepsReturnCode | typeof OK_MOVE_DONE;
    MoveIntoRoomIfOnEdge(): void;
    FindPath<Goal extends MoveGoal = MoveGoal>(
      goals: Goal | Goal[] | RoomPosition,
      origin?: RoomPosition,
      maxRooms?: number,
      moveMode?: MoveMode,
      plainCost?: number,
      swampCost?: number,
      maxCost?: number,
      allowedRooms?: Room['name'][],
    ): PathFinderPath;
    IsPathStillValid(path: MovePath | null, targetPos?: RoomPosition, maxTtl?: number): boolean;
  }
}
function isRoomPathable(creep: Creep, roomName: string, maxPathableCost = MAX_PATHABLE_COST): boolean {
  const role = creep.role.constructor as typeof CreepRoleBase;
  return (
    creep.colony.RoomCostCallback(
      roomName,
      role.OwnedRoomPathCost,
      role.ClaimedRoomPathCost,
      role.OtherOwnedRoomPathCost,
      role.HighwayRoomPathCost,
      role.NeutralRoomPathCost,
      role.NeverSeenRoomPathCost,
      role.AllyRoomPathCost,
      role.RivalRoomPathCost,
      role.InvaderRoomPathCost,
    ) <= maxPathableCost
  );
}

Object.defineProperties(Creep.prototype, {
  MovePath: {
    configurable: true,
    get(this: Creep): MovePath | null {
      const existing = this.TickCache.movePath;
      if (existing) return existing;
      if (!this.memory.movePath) return null;
      const serializedPath = this.memory.movePath;
      if (!serializedPath || typeof serializedPath !== 'object' || typeof serializedPath.path !== 'string') {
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
  MoveMode: {
    configurable: true,
    get(this: Creep): MoveMode {
      return (this.memory.moveMode ??= 'long');
    },
    set(this: Creep, value: MoveMode) {
      this.memory.moveMode = value;
    },
  },
});

Creep.prototype.MoveCreep = function (
  this: Creep,
  target: RoomPosition | { pos: RoomPosition },
  opts?: MoveCreepOpts,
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

  // Pathfind unless the caller supplied a path
  if (opts?.path) {
    this.MovePath = opts.path;
  } else if (!this.IsPathStillValid(this.MovePath, targetPos)) {
    const search = this.FindPath({ pos: targetPos, range }, this.pos, undefined, this.MoveMode);
    if (!search || !search.path || search.path.length === 0) {
      this.log.warn('MoveCreep: could not find path.');
      return ERR_NO_PATH;
    }
    // The stored path starts at the creep so its serialized origin is the creep's tile.
    this.MovePath = { time: Game.time, moveMode: this.MoveMode, path: [this.pos, ...search.path] };
  }

  // If we don't have a valid move path, return an error
  if (!this.MovePath || this.MovePath.path.length < 2) {
    return ERR_NO_PATH;
  }

  // Mark that we are attempting to move this tick
  this.TickCache.movementAttempted = true;

  // moveByPath requires its first element to be the next step, not the creep's own tile.
  const result = this.moveByPath(this.MovePath.path.slice(1));

  // Return the move result
  return result;
};

Creep.prototype.MoveIntoRoomIfOnEdge = function (this: Creep): void {
  const state = this.TickCache;
  if (state.movementAttempted) return;
  const awayFromEdge = DirectionIntoRoomFromEdge(EdgeStoodOn(this.pos));
  if (!awayFromEdge) return;
  if (this.move(awayFromEdge) === OK) state.movementAttempted = true;
};

Creep.prototype.FindPath = function <Goal extends MoveGoal = MoveGoal>(
  this: Creep,
  goals: Goal | Goal[] | RoomPosition,
  origin = this.pos,
  maxRooms = 16,
  moveMode: MoveMode = 'long',
  plainCost = RoomPathCosts.PlainCost,
  swampCost = RoomPathCosts.SwampCost,
  maxCost = moveMode === 'long' ? RoomPathCosts.MaxPathCostLong : RoomPathCosts.MaxPathCostAvoid,
  allowedRooms?: string[],
): PathFinderPath {
  return PathFinder.search(origin, goals, {
    maxRooms,
    plainCost,
    swampCost,
    maxCost,
    roomCallback: roomName => {
      if (allowedRooms) {
        if (!allowedRooms.includes(roomName)) return false;
      } else {
        if (!isRoomPathable(this, roomName)) return false;
      }

      const visibleRoom = Game.rooms[roomName];
      let matrix: CostMatrix;
      if (!visibleRoom) {
        // Since the room is invisible, we can't tell where creeps are and
        // can't respect the value of `avoidCreeps`.
        const mem = Memory.rooms[roomName];
        matrix = !!mem?.pathfindingCostMatrix
          ? PathFinder.CostMatrix.deserialize(mem.pathfindingCostMatrix)
          : new PathFinder.CostMatrix();
      } else {
        matrix = moveMode === 'long' ? visibleRoom.StructuresCostMatrix : visibleRoom.CreepsCostMatrix;
      }

      // Opportunity to modify the cost matrix further here.
      return matrix;
    },
  });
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

  // Exact match: a neighbouring step would otherwise match the origin tile again after the creep moves.
  const stepIndex = movePath.path.findIndex(pos => pos.isEqualTo(this.pos));
  if (stepIndex === -1) {
    this.log.debug('Creep position is not on path', { movePath: SerializeMovePath(movePath) });
    return false;
  }

  // If the creep is on the last step, the path is spent.
  if (stepIndex === movePath.path.length - 1) return false;

  // Trim the path before the current step, as those steps have already been passed.
  if (stepIndex > 0) {
    movePath.path = movePath.path.slice(stepIndex);
  }

  // If the remainder of the path goes through any rooms that are now unpathable, it's no longer valid.
  // A path crosses each room once, so comparing with the previous step skips repeats.
  let previousRoomName: string | undefined;
  for (let i = 1; i < movePath.path.length; i++) {
    const stepRoomName = movePath.path[i].roomName;
    if (stepRoomName === previousRoomName) continue;
    previousRoomName = stepRoomName;
    if (isRoomPathable(this, stepRoomName)) continue;
    this.log.debug('Remaining path goes through rooms that are no longer pathable', {
      movePath: SerializeMovePath(movePath),
      remainingPath: SerializePath(movePath.path.slice(1)),
      unpathableRoom: stepRoomName,
    });
    return false;
  }

  // Looks good to go still!
  return true;
};
