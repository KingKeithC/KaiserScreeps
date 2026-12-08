import { sum } from 'lodash';
import { Mine } from 'tasks';
import type { CreepTask } from 'types/tasks';
import { Sorts, MakeBody } from 'utils/Collections';
import { TryCollectFromAdjacent, TryTransferToAdjacent } from 'utils/CreepUtils';
import { CreepRoleBase } from './Role';
import type { CreepRole } from 'types/roles';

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

    const towerDemand = creep.NearbyTowers.reduce(
      (total, tower) => total + tower.store.getFreeCapacity(RESOURCE_ENERGY),
      0,
    );

    if (creep.HasNonEnergy) {
      // Drop it
      for (const resourceType of Object.keys(creep.store) as ResourceConstant[]) {
        if (resourceType === RESOURCE_ENERGY) continue;
        if (creep.store[resourceType] > 0) {
          creep.drop(resourceType);
        }
      }
    } else if (creep.HasEnergy) {
      // Give energy to adjacent structures that need it
      if (towerDemand > 50 && TryTransferToAdjacent(creep, creep.NearbyTowers, [RESOURCE_ENERGY]) === OK) return;
      if (TryTransferToAdjacent(creep, creep.NearbyLinkSenders, [RESOURCE_ENERGY]) === OK) return;
      if (TryTransferToAdjacent(creep, creep.NearbyContainers) === OK) return;
    } else {
      // Collect energy if we have none
      if (
        TryCollectFromAdjacent(
          creep,
          creep.NearbyDroppedResources,
          undefined,
          sum(creep.NearbyDroppedResources.map(d => d.amount)),
        ) === OK
      )
        return;
      const linkDemand = creep.NearbyLinkReceivers.reduce(
        (total, link) => total + link.store.getFreeCapacity(RESOURCE_ENERGY),
        0,
      );
      if (TryCollectFromAdjacent(creep, creep.NearbyContainers, [RESOURCE_ENERGY], linkDemand + towerDemand) === OK)
        return;
    }

    if (!(creep.CurrentTask instanceof Mine && creep.CurrentTask.target instanceof Source)) return;
    if (creep.CurrentTask.target.energy > 0) return;

    // If we reach this point, the miner is in its assigned mining position
    // but cannot mine because the source is empty and it has no energy to give away.

    // Repair whatever is in range according to the Tower's repair rules
    const repairGroup = creep.room.RepairPriority?.filter(s => s.pos.getRangeTo(creep.pos) <= 3);
    if (repairGroup && repairGroup.length > 0) {
      const target = repairGroup.sort(Sorts.StructureHitsRatioAsc)[0];
      if (target) if (creep.repair(target) === OK) return;
    }

    // If there are construction sites nearby, try to build them before idling
    for (const construction of creep.pos
      .findInRange(FIND_MY_CONSTRUCTION_SITES, 3)
      .sort(Sorts.ConstructionProgressRatioAsc))
      if (creep.build(construction) === OK) return;
  }
}
