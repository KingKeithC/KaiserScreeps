import { flatten, groupBy } from 'lodash';
import { Dismantle, GuardTask } from 'tasks';
import { Attack } from 'tasks/Attack';
import type { CreepTask } from 'types/tasks';
import { Filters, MakeBody } from 'utils/Collections';
import { CreepRoleBase } from './Role';
import type { CreepRole } from 'types/roles';

export class Defender extends CreepRoleBase implements CreepRole {
  readonly groupName = 'Warriors';
  readonly roleName = 'Defender';
  readonly priority = 2;

  GetNewCreepBody(): BodyPartConstant[] {
    return MakeBody([TOUGH, 2], [ATTACK, 2], [MOVE, 3], [HEAL, 1]);
  }

  IsSpawnNeeded(room: Room): boolean {
    return this.IsRoleUnderRoomQuota(room);
  }

  // 1 For each hostile
  override GetMinQuota(room: Room): number {
    const allHostiles = flatten(room.WorkableClaimedRooms.map(wcr => wcr.Hostiles)).length;
    if (allHostiles >= room.MinHostilesForResponse) return allHostiles;
    return 0;
  }

  public SelectNextTask(creep: Creep): CreepTask | null {
    const hostile = this.FindNearestHostile(creep);
    if (hostile) return new Attack(hostile);

    const hostileStructure = this.FindSameRoomHostileStructure(creep);
    if (hostileStructure) return new Dismantle(hostileStructure);

    const rampart = creep.pos.findClosestByPath(FIND_MY_STRUCTURES, { filter: Filters.StructureRampart });
    if (rampart) return new GuardTask(rampart);

    return null;
  }

  public OnSpawn(creep: Creep): void {
    creep.notifyWhenAttacked(false);
  }

  TickCreep(creep: Creep): void {
    this.AttackOrHeal(creep);
  }

  FindLeastTargetedHostile(room: Room): Creep | null {
    const attacksByTarget = groupBy([...room.AssignedTasks(Attack)], a => a.target);
    for (const [_, creeps] of room.HostilesByRoom)
      for (const c of creeps) if ((attacksByTarget[c.id] ?? []).length === 0) return c;
    return null;
  }

  FindNearestHostile(creep: Creep): Creep | null {
    // Find Hostiles in the current room
    for (const [room, creeps] of creep.AssignedRoom.HostilesByRoom) {
      const roomName = room instanceof Room ? room.name : room;
      if (roomName === creep.room.name) {
        const found = creep.pos.findClosestByPath(creeps, {
          costCallback: (rn: string, cm: CostMatrix) => creep.colony.RoomCostMatrixMapper(rn, cm),
        });
        if (found) return found;
      }
    }
    return null;
  }

  FindSameRoomHostileStructure(creep: Creep): AnyOwnedStructure | null {
    const structures = flatten(Object.values(creep.AssignedRoom.HostileStructuresByOwner));
    const closest = creep.pos.findClosestByPath(structures, {
      costCallback: (rn: string, cm: CostMatrix) => creep.colony.RoomCostMatrixMapper(rn, cm, false),
    });
    if (closest) return closest;
    return null;
  }
}
