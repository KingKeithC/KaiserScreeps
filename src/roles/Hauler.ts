import { CreepExtra } from 'CreepExtra';
import { RoomExtra } from 'RoomExtra';
import { CreepTask } from 'tasks/types';
import { Filters, MakeBody } from 'utils/Collections';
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
  ];

  GetNewCreepBody(room: RoomExtra): BodyPartConstant[] {
    return this.GetFirstAvailableBodyWithZygote(
      this.PossibleBodies,
      room,
      this.PossibleBodies[this.PossibleBodies.length - 1],
    );
  }

  IsSpawnNeeded(room: RoomExtra): boolean {
    return (room.controller?.level ?? 0) > 3 && room.storage !== undefined;
  }

  SelectNextTask(creep: CreepExtra): CreepTask | null {
    return this.SelectHaulerTask(creep);
  }

  TickCreep(creep: CreepExtra): void {
    if (this.AmbientWorkerTransfers(creep)) return;
    if (
      TryTransferToAdjacent(
        creep,
        creep.pos.findInRange(FIND_MY_CREEPS, 1, { filter: Filters.CreepMemoryRoleName('Worker') }),
        [RESOURCE_ENERGY],
      ) === OK
    )
      return;
  }
}
