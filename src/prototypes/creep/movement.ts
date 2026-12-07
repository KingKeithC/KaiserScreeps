import { flatten } from 'lodash';
import { DEFAULT_RANGE, MAX_PATHABLE_COST, RoomPathCosts } from 'Data';
import type { MoveGoal, MoveGoals, MoveMode, MovePath, SerializedMovePath, SerializedPath } from 'types/position';
import { EdgeStoodNextTo, EdgeStoodOn, FromEdgeIntoRoom as DirectionIntoRoomFromEdge } from 'utils/CreepUtils';
import { DeserializeMovePath, OK_MOVE_DONE, SerializeMovePath, SerializePath } from 'utils/Position';

declare global {
  interface CreepMemory {
    moveMode?: MoveMode;
    movePath?: SerializedMovePath;
    ownedRoomPathCost?: Creep['OwnedRoomPathCost'];
    allyRoomPathCost?: Creep['AllyRoomPathCost'];
    rivalRoomPathCost?: Creep['RivalRoomPathCost'];
    neutralRoomPathCost?: Creep['NeutralRoomPathCost'];
    highwayRoomPathCost?: Creep['HighwayRoomPathCost'];
    neverSeenRoomPathCost?: Creep['NeverSeenRoomPathCost'];
    invaderRoomPathCost?: Creep['InvaderRoomPathCost'];
    claimedRoomPathCost?: Creep['ClaimedRoomPathCost'];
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
    OwnedRoomPathCost: number;
    ClaimedRoomPathCost: number;
    AllyRoomPathCost: number;
    RivalRoomPathCost: number;
    NeutralRoomPathCost: number;
    HighwayRoomPathCost: number;
    NeverSeenRoomPathCost: number;
    InvaderRoomPathCost: number;
    // Returns OK_MOVE_DONE when in range; otherwise returns the moveTo result.
    MoveCreep(target: RoomPosition | { pos: RoomPosition }, opts?: MoveToOpts): ScreepsReturnCode | typeof OK_MOVE_DONE;
    MoveIntoRoomIfOnEdge(): void;
    /** The candidate that is cheapest to reach to within `range`, or null if none is reachable. */
    FindNearest<T extends _HasRoomPosition>(candidates: T[], range?: number): T | null;
    FindPath(goals: MoveGoals): [ReturnType<PathFinder['search']>, Room['name'][]];
    NewMovePath(goals: MoveGoals): MovePath | null;
    IsPathStillValid(path: MovePath | null, targetPos?: RoomPosition, maxTtl?: number): boolean;
  }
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

Object.defineProperties(Creep.prototype, {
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
  MoveMode: {
    configurable: true,
    get(this: Creep): MoveMode {
      return (this.memory.moveMode ??= 'long');
    },
    set(this: Creep, value: MoveMode) {
      this.memory.moveMode = value;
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
});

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

Creep.prototype.MoveIntoRoomIfOnEdge = function (this: Creep): void {
  const state = this.TickCache;
  if (state.movementAttempted) return;
  const awayFromEdge = DirectionIntoRoomFromEdge(EdgeStoodOn(this.pos));
  if (!awayFromEdge) return;
  if (this.move(awayFromEdge) === OK) state.movementAttempted = true;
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
