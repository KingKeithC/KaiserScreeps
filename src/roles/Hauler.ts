import { Transfer } from 'tasks';
import { CreepTask } from 'tasks/types';
import { MakeBody } from 'utils/Collections';
import { TryTransferToAdjacent } from 'utils/CreepUtils';
import { CreepRole, CreepRoleBase } from './Role';

export class Hauler extends CreepRoleBase implements CreepRole {
  override roleName = 'Hauler';
  override groupName = 'Workers';
  override priority = 12;

  GetMinQuota() {
    return 2;
  }

  PossibleBodies = [
    MakeBody([MOVE, 15], [CARRY, 30]), // 2250, RCL6
    MakeBody([MOVE, 12], [CARRY, 24]), // 1800, RCL5
    MakeBody([MOVE, 9], [CARRY, 17]), // 1300, RCL4
    MakeBody([MOVE, 6], [CARRY, 10]), // 800, RCL3
    MakeBody([MOVE, 4], [CARRY, 7]), // 550, RCL2
  ];

  GetNewCreepBody(room: Room): BodyPartConstant[] {
    return this.GetFirstAvailableBodyWithZygote(
      this.PossibleBodies,
      room,
      this.PossibleBodies[this.PossibleBodies.length - 1],
    );
  }

  IsSpawnNeeded(room: Room): boolean {
    return (room.controller?.level ?? 0) > 1;
  }

  SelectNextTask(creep: Creep): CreepTask | null {
    return this.SelectHaulerTask(creep);
  }

  TickCreep(creep: Creep): void {
    const isCollecting =
      creep.currentTask && creep.currentTask.action === Transfer.action && (creep.currentTask as Transfer).hasTake;

    // Only do the ambient transfers if
    // - we are not currently doing a collect transfer task,
    // - and we are not empty
    if (!creep.IsEmpty && !isCollecting) if (this.AmbientWorkerTransfers(creep)) return;

    if (
      TryTransferToAdjacent(
        creep,
        creep.NearbyMyCreepsOfRole('Worker').filter(c => c.FreeCapacity() > 0),
        [RESOURCE_ENERGY],
      ) === OK
    )
      return;
  }
}
