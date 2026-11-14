/* eslint-disable @typescript-eslint/no-unused-vars */
import { CreepExtra } from 'Creep';
import { some } from 'lodash';
import { RoomExtra } from 'Room';
import { Build, Mine, Repair, Transfer, UpgradeController } from 'tasks';
import { CreepTask } from 'tasks/types';
import { MakeBody } from 'utils/Collections';
import { CreepRoleBase, CreepRole } from './Role';

export class Worker extends CreepRoleBase implements CreepRole {
  readonly priority: number = 10;
  readonly groupName = 'Workers';
  readonly roleName: string = 'Worker';

  PossibleBodies = [
    MakeBody([WORK, 12], [CARRY, 9], [MOVE, 11]), // 2300, RCL 6
    MakeBody([WORK, 10], [CARRY, 7], [MOVE, 9]), // 1800, RCL 5
    MakeBody([WORK, 6], [CARRY, 7], [MOVE, 7]), // 1300, RCL 4
    MakeBody([WORK, 2], [CARRY, 4], [MOVE, 3]), // 550, RCL 3
  ];

  GetNewCreepBody(room: RoomExtra): BodyPartConstant[] {
    return this.GetFirstAvailableBodyWithZygote(
      this.PossibleBodies,
      room,
      MakeBody([CARRY, 2], [WORK, 1], [MOVE, 2]),
      CREEP_LIFE_TIME * 1.5,
    );
  }

  TickCreep(creep: CreepExtra): void {
    this.AmbientWorkerTransfers(creep);
  }

  GetMinQuota(room: RoomExtra) {
    return room.WorkableClaimedSources.length;
  }

  IsSpawnNeeded(room: RoomExtra) {
    return true;
  }

  override RetireEnabled = true;

  SelectNextTask(creep: CreepExtra): CreepTask | null {
    const haulerCount = creep.AssignedRoom.GetAssignedCreepsOfRole('Hauler').length;
    const storage = creep.AssignedRoom.storage;
    const storageLow =
      storage !== undefined &&
      storage.store.getUsedCapacity(RESOURCE_ENERGY) < creep.AssignedRoom.StorageWartimeEnergyBuffer;

    // ------ STORE ------
    if (storage && !creep.IsEmpty && (creep.HasNonEnergy || storageLow || haulerCount === 0)) {
      const store = Transfer.stash(creep, storage);
      if (store) return store;
    }

    // ------ SUPPLY ------
    if (!creep.IsEmpty) {
      let spend: CreepTask | null = UpgradeController.maintain(creep);
      if (haulerCount === 0) spend = Transfer.supply(creep, creep.AssignedRoom.SpawnsOrExtensions);
      if ((creep.AssignedRoom.controller?.level ?? 0) >= 3) spend ??= this.NearestRepair(creep);
      spend ??= this.NearestConstruction(creep);
      spend ??= UpgradeController.upgrade(creep);
      if (spend) return spend;
    }

    // ------ GATHER ------
    if (!creep.IsFull) {
      let gather;
      if (storage && !storageLow)
        gather = Transfer.fromStorage(creep.AssignedRoom, creep.AssignedRoom.StorageWartimeEnergyBuffer);

      gather ??= Transfer.supply(creep, { collect: [RESOURCE_ENERGY] });
      gather ??= Mine.anyUnfilled(creep.AssignedRoom);
      if (gather) return gather;
    }

    // ------ RETIREMENT ------

    // Log a warning if we found nothing to do
    // Ignore the warning if all the sources are out of energy, as
    // that can cause it to spam when everything is running at peak efficiency
    const shouldRetire = some(
      creep.AssignedRoom.FlatMapOverRoomsInClaimedArea(r =>
        r instanceof Room ? [r.find(FIND_SOURCES_ACTIVE).length > 0] : [false],
      ),
    );
    if (shouldRetire) {
      this.log.warn('No task is available despite active energy sources.', {
        '<creep>': creep,
        idle: creep.LifetimeIdle,
      });
      const retirement = this.ConsiderRetirement(creep);
      if (retirement) return retirement;
    }

    return null;
  }
}
