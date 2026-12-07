import { Transfer } from 'tasks';
import type { CreepTask } from 'types/tasks';
import { MakeBody } from 'utils/Collections';
import { TryTransferToAdjacent } from 'utils/CreepUtils';
import { FilterActive } from 'utils/RoomUtils';
import { CreepRoleBase } from './Role';
import type { CreepRole } from 'types/roles';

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
    // Store any non-energy resources first
    if (creep.HasNonEnergy) {
      const storeNonEnergy = Transfer.ToStorage(creep);
      if (storeNonEnergy) return storeNonEnergy;
    }

    if (creep.HasEnergy) {
      // Resupply the spawns/extensions
      const spawnSupply = Transfer.Find(creep, { supplyCandidates: creep.AssignedRoom.SpawnsOrExtensions });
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
    }

    if (!creep.IsFull) {
      let gather;

      // Prioritize gathering from storage when spawns need energy
      if (creep.AssignedRoom.energyAvailable < creep.AssignedRoom.energyCapacityAvailable)
        gather = Transfer.FromStorage(creep, 0);

      // Otherwise, prioritize LinkReceivers
      if (!gather) {
        const linkReceiver = creep.AssignedRoom.LinkReceivers.find(
          link => link.isActive() && link.store.getFreeCapacity(RESOURCE_ENERGY) > 0,
        );
        if (linkReceiver) gather = Transfer.Find(creep, { collectCandidates: [linkReceiver] });
      }

      // Or look for energy sources in the workable area of the assigned room
      gather ??= Transfer.Find(creep, {
        collectCandidates: creep.colony.Logistics.Sources(
          creep.AssignedRoom.WorkableAreaRoomNames,
          RESOURCE_ENERGY,
        ).map(source => source[0]),
        resourceTypes: [RESOURCE_ENERGY],
      });

      // Or look for any available containers to gather anything else
      gather ??= Transfer.Find(creep, {
        collectCandidates: creep.AssignedRoom.Containers,
        resourceTypes: RESOURCES_ALL,
      });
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
    const isCollecting =
      creep.CurrentTask && creep.CurrentTask.action === Transfer.action && (creep.CurrentTask as Transfer).hasTake;

    // Only do the common transfers if we are not on a collection task
    if (!isCollecting && this.AmbientWorkerTransfers(creep)) return;
    if (isCollecting && TryTransferToAdjacent(creep, [creep.NearbyUsableStorage]) === OK) return;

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
