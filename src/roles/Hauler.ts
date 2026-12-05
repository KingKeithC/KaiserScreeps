import { Transfer } from 'tasks';
import { CreepTask } from 'tasks/types';
import { MakeBody } from 'utils/Collections';
import { TryTransferToAdjacent } from 'utils/CreepUtils';
import { FilterActive } from 'utils/RoomUtils';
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
    // Store any non-energy resources first
    const store = this.SelectStashNonEnergyTask(creep);
    if (store) return store;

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

      // Leftover energy or resources can be stored
      const storeTask = Transfer.stash(creep);
      if (storeTask) return storeTask;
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

      // Or look for any available containers to gather from
      gather ??= Transfer.Find(creep, {
        collectCandidates: creep.AssignedRoom.Containers,
        resourceTypes: RESOURCES_ALL,
      });
      if (gather) return gather;
    }

    return null;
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
