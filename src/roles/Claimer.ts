import { Claim, Move } from 'tasks';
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
    return room.UnworkedClaims.length > 0;
  }

  // Claims already being worked still need their claimer, so they count toward quota.
  override GetMinQuota(room: Room): number {
    const claims = new Set<string>(room.ClaimedNearby);
    for (const flag of room.colony.GetClaimFlags())
      if (Game.map.getRoomLinearDistance(flag.pos.roomName, room.name) === 1) claims.add(flag.pos.roomName);
    return claims.size;
  }

  override SelectNextTask(creep: Creep): CreepTask | null {
    if (creep.AssignedRoom.UnworkedClaims.length === 0) return null;
    if (creep.AssignedRoom.UnworkedClaims.includes(creep.pos.roomName) && creep.room.controller)
      return new Claim(creep.room.controller, creep.room.TryToClaim);
    const pendingClaim = creep.AssignedRoom.UnworkedClaims.pop();
    if (!pendingClaim) return null;
    return new Move(new RoomPosition(25, 25, pendingClaim), 20);
  }

  TickCreep(creep: Creep): void {
    if (!creep.room.My && creep.room.ClaimFlags.length > 0) creep.colony.StakeClaimOnRoom(creep);
  }
}
