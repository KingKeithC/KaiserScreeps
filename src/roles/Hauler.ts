import { Transfer } from 'tasks';
import type { CreepTask } from 'types/tasks';
import { MakeBody } from 'utils/Collections';
import { TryTransferToAdjacent } from 'utils/CreepUtils';
import { FilterActive } from 'utils/RoomUtils';
import { CreepRoleBase } from './Role';
import type { CreepRole } from 'types/roles';
import { RESOURCES_NON_ENERGY } from 'Data';

export class Hauler extends CreepRoleBase implements CreepRole {
  override roleName = 'Hauler';
  override groupName = 'Workers';
  override priority = 12;

  static override readonly MaxTaskAttempts = 2;

  GetMinQuota() {
    return 1;
  }

  PossibleBodies = [
    MakeBody([MOVE, 15], [CARRY, 30]), // 2250, RCL6
    MakeBody([MOVE, 12], [CARRY, 24]), // 1800, RCL5
    MakeBody([MOVE, 9], [CARRY, 17]), // 1300, RCL4
    MakeBody([MOVE, 6], [CARRY, 10]), // 800, RCL3
    MakeBody([MOVE, 4], [CARRY, 7]), // 550, RCL2
    MakeBody([MOVE, 2], [CARRY, 4]), // 300, RCL1
  ];

  GetNewCreepBody(room: Room): BodyPartConstant[] {
    return this.GetFirstAvailableBodyWithZygote(
      this.PossibleBodies,
      room,
      this.PossibleBodies[this.PossibleBodies.length - 1],
    );
  }

  IsSpawnNeeded(room: Room): boolean {
    return room.controller?.my ?? false;
  }

  SelectNextTask(creep: Creep): CreepTask | null {
    const haulerCount = creep.AssignedRoom.OwnedCreeps.filter(c => c.role.roleName === 'Hauler').length;

    // Store any non-energy resources first
    if (creep.HasNonEnergy) {
      const storeNonEnergy = Transfer.ToStorage(creep);
      if (storeNonEnergy) return storeNonEnergy;
    }

    if (creep.HasEnergy) {
      // Resupply the spawns/extensions
      const spawnSupply = Transfer.SupplySpawns(creep);
      if (spawnSupply) return spawnSupply;

      // Or refill towers needing energy that aren't next to a miner
      const tower = this.TowerNotNearMinersAndNeedingEnergy(creep);
      if (tower) return tower;

      // Or refill the terminal with a base amount of energy
      const room = creep.AssignedRoom;
      const terminal = room.terminal;
      if (
        terminal &&
        FilterActive(room, [terminal]).length > 0 &&
        terminal.store.getUsedCapacity(RESOURCE_ENERGY) <= 20_000
      )
        return new Transfer(terminal);

      // Or refill lab energy
      const labs = FilterActive(room, room.Labs).filter(lab => lab.store.getFreeCapacity(RESOURCE_ENERGY) > 0);
      for (const lab of labs) return new Transfer(lab);

      const workerNeedingEnergy = Transfer.Supply(
        creep,
        creep.AssignedRoom.GetAssignedCreepsOfRole('Worker').filter(c => c.FreeCapacity() > 0),
      );
      if (workerNeedingEnergy) return workerNeedingEnergy;
    }

    // If there are no other haulers in the assigned room, restrict allowed rooms to just the assigned room.
    let allowedRooms = creep.colony.FlatMapOverWorkableRooms(room => [room.name]);
    if (creep.AssignedRoom.find(FIND_MY_CREEPS, { filter: c => c.role.roleName === 'Hauler' }).length === 0)
      allowedRooms = [creep.AssignedRoom.name];

    if (!creep.IsFull) {
      let gather;
      // Prioritize LinkReceivers
      const linkReceiver = creep.AssignedRoom.LinkReceivers.find(
        link => link.isActive() && link.store.getFreeCapacity(RESOURCE_ENERGY) > 0,
      );
      if (linkReceiver) gather = Transfer.Gather(creep, [linkReceiver], false, { allowedRooms });

      // Look for energy in our allowed rooms first
      // If the assigned room is not full on energy, include storage in the consideration.
      gather ??= Transfer.Gather(
        creep,
        undefined,
        creep.AssignedRoom.energyAvailable < creep.AssignedRoom.energyCapacityAvailable,
        { resourceTypes: [RESOURCE_ENERGY], allowedRooms },
      );

      // gather ??= Transfer.RetrieveEnergyFromStorage(creep);

      // Then look for anything and everything in other allowed rooms
      if (allowedRooms.length > 1 && haulerCount > 1)
        gather ??= Transfer.Gather(creep, undefined, false, { resourceTypes: RESOURCES_NON_ENERGY });

      gather ??= this.CollectFromMiner(creep);

      if (gather) return gather;
    }

    // Leftover energy or resources can be stored
    if (!creep.IsEmpty) {
      const storeLeftoversTask = Transfer.ToStorage(creep);
      if (storeLeftoversTask) return storeLeftoversTask;
    }

    return null;
  }

  TickCreep(creep: Creep): void {
    const isTransferring = creep.CurrentTask && creep.CurrentTask.action === Transfer.action;
    const isCollecting = isTransferring && (creep.CurrentTask as Transfer).hasTake;

    // Only do the common transfers if we are not on a collection task
    if (!isCollecting && this.AmbientWorkerTransfers(creep)) return;
    if (isTransferring && TryTransferToAdjacent(creep, [creep.NearbyUsableStorage]) === OK) return;

    // Otherwise, try to transfer energy to nearby workers who have free capacity
    if (
      !creep.IsEmpty &&
      TryTransferToAdjacent(
        creep,
        creep.NearbyMyCreepsOfRole('Worker').filter(c => !c.IsFull),
        [RESOURCE_ENERGY],
      ) === OK
    )
      return;
  }
}
