/* eslint-disable @typescript-eslint/no-unused-vars */
import { some } from 'lodash';
import { Build, Mine, Repair, Transfer, UpgradeController } from 'tasks';
import type { CreepTask } from 'types/tasks';
import { MakeBody } from 'utils/Collections';
import { CreepRoleBase } from './Role';
import type { CreepRole } from 'types/roles';
import { TryCollectFromAdjacent, TryTransferToAdjacent } from 'utils/CreepUtils';

export class Worker extends CreepRoleBase implements CreepRole {
  readonly priority: number = 10;
  readonly groupName = 'Workers';
  readonly roleName: string = 'Worker';

  PossibleBodies = [
    // MakeBody([WORK, 12], [CARRY, 9], [MOVE, 11]), // 2300, RCL 6
    MakeBody([WORK, 10], [CARRY, 7], [MOVE, 9]), // 1800, RCL 5
    MakeBody([WORK, 6], [CARRY, 7], [MOVE, 7]), // 1300, RCL 4
    MakeBody([WORK, 2], [CARRY, 4], [MOVE, 3]), // 550, RCL 2
  ];

  GetNewCreepBody(room: Room): BodyPartConstant[] {
    return this.GetFirstAvailableBodyWithZygote(
      this.PossibleBodies,
      room,
      MakeBody([CARRY, 2], [WORK, 1], [MOVE, 2]),
      CREEP_LIFE_TIME * 1.5,
    );
  }

  TickCreep(creep: Creep): void {
    const isTransferring = creep.CurrentTask && creep.CurrentTask.action === Transfer.action;
    const isStoring = isTransferring && !(creep.CurrentTask as Transfer).hasTake;

    // Try to transfer to adjacent usable storage if carrying non-energy resources.
    if (creep.HasNonEnergy && !isStoring) if (TryTransferToAdjacent(creep, [creep.NearbyUsableStorage]) === OK) return;

    // Try to collect from adjacent usable storage if not full.
    if (!creep.IsFull) if (TryCollectFromAdjacent(creep, [creep.NearbyUsableStorage], [RESOURCE_ENERGY]) === OK) return;

    if (this.AmbientWorkerTransfers(creep)) return;
  }

  GetMinQuota(room: Room) {
    return room.WorkableClaimedSources.length;
  }

  IsSpawnNeeded(room: Room) {
    return true;
  }

  SelectNextTask(creep: Creep): CreepTask | null {
    const haulerCount = creep.AssignedRoom.GetAssignedCreepsOfRole('Hauler').length;

    // Store any non-energy resources first
    if (creep.HasNonEnergy) {
      const storeNonEnergy = Transfer.ToStorage(creep);
      if (storeNonEnergy) return storeNonEnergy;
    }

    // ------ SUPPLY ------
    if (creep.HasEnergy) {
      let spend: CreepTask | null = UpgradeController.maintain(creep);
      if (haulerCount === 0) spend ??= Transfer.Supply(creep, creep.AssignedRoom.SpawnsOrExtensions);
      spend ??= this.NearestRepair(creep);
      spend ??= this.NearestConstruction(creep);
      spend ??= UpgradeController.upgrade(creep);
      if (spend) return spend;
    }

    // ------ GATHER ------
    if (!creep.IsFull) {
      let gather: CreepTask | null = Transfer.Gather(creep);
      gather ??= Transfer.Find(creep, {
        collectCandidates: this.colony.Storage(creep.AssignedRoom),
        resourceTypes: [RESOURCE_ENERGY],
        retainAmount: creep.AssignedRoom.StorageWartimeEnergyBuffer,
      });
      gather ??= this.CollectFromMiner(creep);
      if (creep.getActiveBodyparts(WORK) > 0) gather ??= Mine.anyUnfilled(creep.AssignedRoom);
      if (gather) return gather;
    }

    // ------ RETIREMENT ------

    // Log a warning if we found nothing to do
    // Ignore the warning if all the sources are out of energy, as
    // that can cause it to spam when everything is running at peak efficiency
    const shouldRetire = some(creep.colony.FlatMapOverWorkableRooms(r => [r.find(FIND_SOURCES_ACTIVE).length > 0]));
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
