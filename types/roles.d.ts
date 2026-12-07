import type { Colony } from 'Colony';
import type { CreepTask } from 'types/tasks';

export interface CreepRole {
  readonly roleName: string;
  readonly groupName: string;
  readonly priority: number; // Lower means higher priority

  toString(): string;
  TickCreep(creep: Creep): void;

  StartOfTick(): void; // Called at the start of the tick, before ticking rooms.
  RoomTickStart(room: Room): void; // Called before ticking the creeps in the room.
  RoomTickEnd(room: Room): void; // Called after ticking the creeps in the room.
  EndOfTick(): void; // Called at the end of the tick, after ticking rooms.

  GetNewCreepName(room: Room): Creep['name']; // Return a new name for a newly spawned creep.
  GetNewCreepBody(room: Room): BodyPartConstant[]; // Return a new body for creeps of this role. See also https://screepspl.us/services/creep-calculator/
  SelectNextTask(creep: Creep): CreepTask | null; // Given a creep who just finished a task, find a new task for them.

  GetGlobalQuota(): number | undefined;
  GetRoomQuota(room: Room): number;

  GetGlobalCreepsInRole(): Creep[]; // Get all creeps assigned to this role in the colony
  GetRoomCreepsInRole(room: Room): Creep[]; // Get all creeps  assigned to this role in the room

  IsSpawnNeeded(room: Room): boolean; // Decide if a spawn is needed for a room.
  OnSpawnScheduled(room: Room, name: Creep['name']): void; // Run after a creep is started spawning.
  OnSpawn(creep: Creep): void; // Run on the first tick after a creep is spawned.
  OnCleanup(room: Room, creepName: Creep['name'], creepMemory: CreepMemory): void;
}

export interface RoleClass<Role extends CreepRole = CreepRole> {
  readonly name: Role['roleName'];
  readonly roleName: Role['roleName'];
  readonly groupName: Role['groupName'];
  readonly priority: Role['priority'];
  readonly prototype: Role;
  new (colony: Colony): Role;
}
