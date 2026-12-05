import { sum } from 'lodash';
import { Mine } from 'tasks';
import { CreepTask } from 'tasks/types';
import { Filters, Sorts, MakeBody } from 'utils/Collections';
import { TryCollectFromAdjacent, TryTransferToAdjacent } from 'utils/CreepUtils';
import { CreepRole, CreepRoleBase } from './Role';

export class Miner extends CreepRoleBase implements CreepRole {
  readonly groupName = 'Miners';
  override readonly roleName: string = 'Miner';
  readonly priority = 5;

  // Don't spawn miners unless there are workers or haulers available.
  IsSpawnNeeded(room: Room): boolean {
    if (room.GetAssignedCreepsOfRole('Worker').length > 0) return true;
    if (room.GetAssignedCreepsOfRole('Hauler').length > 0) return true;
    return false;
  }

  PotentialBodies = [
    // MakeBody([CARRY, 3], [WORK, 13], [MOVE, 7]), // 1800, RCL 5
    MakeBody([CARRY, 1], [WORK, 10], [MOVE, 5]), // 1300, RCL4
    MakeBody([CARRY, 1], [WORK, 6], [MOVE, 3]), // 800, RCL3
    MakeBody([CARRY, 1], [WORK, 4], [MOVE, 1]), // 500, RCL2
  ];

  GetNewCreepBody(room: Room): BodyPartConstant[] {
    return this.GetFirstAvailableBodyWithZygote(this.PotentialBodies, room, MakeBody([CARRY, 2], [WORK, 1], [MOVE, 2]));
  }

  override GetMinQuota(room: Room) {
    return room.WorkableClaimedSources.length;
  }

  SelectNextTask(creep: Creep): CreepTask | null {
    return Mine.forMiner(creep.AssignedRoom, creep);
  }

  TickCreep(creep: Creep): void {
    if (!creep.IsInAssignedMiningPosition()) return; // Don't make us tired

    const linkAndTowerDemand =
      creep.NearbyLinkReceivers.reduce((total, link) => total + link.store.getFreeCapacity(RESOURCE_ENERGY), 0) +
      creep.NearbyTowers.reduce((total, tower) => total + tower.store.getFreeCapacity(RESOURCE_ENERGY), 0);
    if (TryCollectFromAdjacent(creep, creep.NearbyContainers, [RESOURCE_ENERGY], linkAndTowerDemand) === OK) return;

    // Transfers need energy to give, so the neighbour scans only matter while carrying some.
    if (creep.store.getUsedCapacity(RESOURCE_ENERGY) > 0) {
      const nearbyWorkersNeedingEnergy = creep.NearbyMyCreepsOfRoleGroup('Workers').filter(c => c.FreeCapacity() > 0);
      if (TryTransferToAdjacent(creep, nearbyWorkersNeedingEnergy, [RESOURCE_ENERGY]) === OK) return;

      // Alternate between transferring to towers and link senders each tick to balance load
      if (Game.time % 2 === 0 && TryTransferToAdjacent(creep, creep.NearbyTowers, [RESOURCE_ENERGY]) === OK) return;
      if (Game.time % 2 === 1 && TryTransferToAdjacent(creep, creep.NearbyLinkSenders, [RESOURCE_ENERGY]) === OK)
        return;
    }

    if (
      TryCollectFromAdjacent(
        creep,
        creep.NearbyDroppedResources,
        undefined,
        sum(creep.NearbyDroppedResources.map(d => d.amount)),
      ) === OK
    )
      return;

    if (TryTransferToAdjacent(creep, creep.NearbyContainers) === OK) return;

    if (!(creep.currentTask instanceof Mine && creep.currentTask.target instanceof Source)) return;
    if (creep.currentTask.target.energy > 0) return;

    // Source is out of energy, so can't mine, repair whatever is around us
    for (const repair of creep.pos
      .findInRange(FIND_STRUCTURES, 3, { filter: s => Filters.Damaged(s) && !Filters.StructureWallOrRampart(s) })
      .sort(Sorts.StructureHitsRatioAsc))
      if (creep.repair(repair) === OK) return;

    // If there are construction sites nearby, try to build them before idling
    for (const construction of creep.pos
      .findInRange(FIND_MY_CONSTRUCTION_SITES, 3)
      .sort(Sorts.ConstructionProgressRatioAsc))
      if (creep.build(construction) === OK) return;
  }
}
