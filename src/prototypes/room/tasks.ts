import { Claim, Mine } from 'tasks';
import { SignController } from 'tasks/SignController';
import type { CreepRole } from 'types/roles';
import type { CreepTask, TaskClass } from 'types/tasks';
import type { MiningPosition } from 'types/room';
import { AssignedTasksWithEntity, DeserializeRoomPosition, Filters, TasksOfEntities } from 'utils/Collections';

declare global {
  interface Room {
    readonly AssignedCreeps: Creep[];
    readonly UnworkedClaims: Room['name'][];
    GetAssignedCreepsOfRole(...roleNames: CreepRole['roleName'][]): Creep[];
    GetAssignedCreepsOfRoleGroup(roleGroupName: CreepRole['groupName']): Creep[];
    /** Pass `excluding` to omit a creep's own (possibly just-completed) task from the results. */
    AssignedTasks<Task extends CreepTask = CreepTask>(
      taskClass?: TaskClass<Task>,
      excluding?: Creep,
    ): IterableIterator<Task>;
    AssignedTasksWithCreep<Task extends CreepTask = CreepTask>(
      taskClass?: TaskClass<Task>,
      excluding?: Creep,
    ): IterableIterator<[Creep, Task]>;
    /** Positions next to Sources/Extractors that are not the target of any other miners in the colony. */
    AvailableMiningSources(excluding?: Creep): MiningPosition[];
    /** Unoccupied positions next to Sources/Extractors. Positions may already have miners allocated to them. */
    UnfilledMiningPositions(): MiningPosition[];
    SelectRoomTask(creep: Creep): CreepTask | null;
  }
}

Object.defineProperties(Room.prototype, {
  AssignedCreeps: {
    configurable: true,
    get(this: Room): Creep[] {
      const isAssignedToRoom = Filters.CreepMemoryRoomName(this.name);
      return (this.TickCache.assignedCreeps ??= Array.from(this.colony.MyCreeps).filter(
        creep => !creep.spawning && isAssignedToRoom(creep),
      ));
    },
  },
  UnworkedClaims: {
    configurable: true,
    get(this: Room): Room['name'][] {
      const unworked = new Set<string>();
      this.ClaimedNearby.forEach(rn => unworked.add(rn));
      this.colony
        .GetClaimFlags()
        .filter(flag => Game.map.getRoomLinearDistance(flag.pos.roomName, this.name) === 1)
        .forEach(flag => unworked.add(flag.pos.roomName));
      for (const [_c, claimTask] of this.colony.AssignedTasksWithCreep(Claim))
        unworked.delete(claimTask.targetRoomPosition.roomName);
      return Array.from(unworked.values());
    },
  },
});

Room.prototype.GetAssignedCreepsOfRole = function (this: Room, ...roleNames: CreepRole['roleName'][]): Creep[] {
  if (roleNames.length === 0) return [];
  const cache = this.TickCache.assignedCreepsOfRole;
  const ret: Creep[] = [];
  for (const roleName of roleNames) {
    cache[roleName] ??= this.AssignedCreeps.filter(Filters.CreepMemoryRoleName(roleName));
    ret.push(...cache[roleName]);
  }
  return ret;
};

Room.prototype.GetAssignedCreepsOfRoleGroup = function (this: Room, roleGroupName: CreepRole['groupName']): Creep[] {
  const cache = this.TickCache.assignedCreepsOfRoleGroup;
  return (cache[roleGroupName] ??= this.AssignedCreeps.filter(Filters.CreepRoleGroupName(roleGroupName)));
};

Room.prototype.AssignedTasks = function* <Task extends CreepTask = CreepTask>(
  this: Room,
  taskClass?: TaskClass<Task>,
  excluding?: Creep,
): IterableIterator<Task> {
  yield* TasksOfEntities<Creep, CreepTask, Task>(this.AssignedCreeps, taskClass, excluding);
};

Room.prototype.AssignedTasksWithCreep = function* <Task extends CreepTask = CreepTask>(
  this: Room,
  taskClass?: TaskClass<Task>,
  excluding?: Creep,
): IterableIterator<[Creep, Task]> {
  yield* AssignedTasksWithEntity<Creep, CreepTask, Task>(this.AssignedCreeps, taskClass, excluding);
};

Room.prototype.AvailableMiningSources = function (this: Room, excluding?: Creep): MiningPosition[] {
  const ret = [];
  const assignedSources = [...this.AssignedTasks(Mine, excluding)].map(p => p.targetId);
  for (const [_room, mines] of this.WorkableClaimedMiningPositions)
    for (const mine of mines) if (!assignedSources.some(amp => amp === mine.source)) ret.push(mine);
  return ret;
};

Room.prototype.UnfilledMiningPositions = function (this: Room): MiningPosition[] {
  const ret = [];
  for (const [_room, mines] of this.WorkableClaimedMiningPositions)
    for (const mine of mines) {
      const pos = DeserializeRoomPosition(mine.pos);
      if (!(pos.roomName in Game.rooms)) {
        // If we can't see the room, it must be free.
        ret.push(mine);
        continue;
      }

      // If we can see the room, rule out positions that are filled
      if (pos.lookFor(LOOK_CREEPS).length === 0) ret.push(mine);
    }
  return ret;
};

Room.prototype.SelectRoomTask = function (this: Room, creep: Creep): CreepTask | null {
  if (!this.controller) return null;

  // Dispatch a controller signing task if there isn't already one
  for (const [_c, t] of this.colony.AssignedTasksWithCreep(SignController, creep))
    if (t.targetId === this.controller.id) return null;
  return SignController.GetSigningTask(this.controller, this.ControllerSign);
};
