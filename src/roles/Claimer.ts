import { Claim, DeserializeTask } from 'tasks';
import type { CreepTask } from 'types/tasks';
import { GetValueByName, MakeBody } from 'utils/Collections';
import { FirstBodyByEnergyCapacity } from 'utils/RoomUtils';
import { CreepRoleBase } from './Role';
import type { CreepRole } from 'types/roles';

export class Claimer extends CreepRoleBase implements CreepRole {
  readonly groupName = 'Warriors';
  readonly roleName = 'Claimer';
  readonly priority = 2;

  PossibleBodies = [
    MakeBody([MOVE, 2], [CLAIM, 2]), // 1300
    MakeBody([MOVE, 1], [CLAIM, 1]), // 650
  ];

  GetNewCreepBody(room: Room): BodyPartConstant[] {
    return (
      FirstBodyByEnergyCapacity(room, ...this.PossibleBodies) ?? this.PossibleBodies[this.PossibleBodies.length - 1]
    );
  }

  private dontSpawnBefore: { [roomName: Room['name']]: number } = {};

  IsSpawnNeeded(room: Room): boolean {
    const dontSpawnHereBefore = GetValueByName(this.dontSpawnBefore, room, () => Game.time);
    if (dontSpawnHereBefore > Game.time) return false;
    return this.FindAvailableClaim(room) !== null;
  }

  // Claims already being worked still need their claimer, so they count toward quota.
  override GetMinQuota(room: Room): number {
    return this.ClaimRoomNames(room).size;
  }

  override SelectNextTask(creep: Creep): CreepTask | null {
    return this.FindAvailableClaim(creep.AssignedRoom, creep);
  }

  private ClaimRoomNames(room: Room): Set<Room['name']> {
    const names = new Set<Room['name']>(room.ClaimedNearby);
    for (const flag of room.colony.GetClaimFlags())
      if (Game.map.getRoomLinearDistance(flag.pos.roomName, room.name) === 1) names.add(flag.pos.roomName);
    return names;
  }

  // Excludes claims that another creep is already working.
  private FindAvailableClaim(room: Room, excluding?: Creep): Claim | null {
    const taken = new Set<string>();
    for (const task of room.colony.AssignedTasks(Claim, excluding)) taken.add(task.targetId);
    for (const name of this.ClaimRoomNames(room)) {
      const claim = this.ClaimForRoomName(name);
      if (claim && !taken.has(claim.targetId)) return claim;
    }
    return null;
  }

  // Visible rooms are live; invisible rooms use the claim saved when they were last seen.
  private ClaimForRoomName(name: Room['name']): Claim | null {
    const room = Game.rooms[name];
    if (room) return room.ClaimTask;
    return DeserializeTask(Memory.rooms[name]?.claimTask) as Claim | null;
  }

  TickCreep(creep: Creep): void {
    if (!creep.room.My && creep.room.ClaimFlags.length > 0) creep.colony.StakeClaimOnRoom(creep);
  }
}
