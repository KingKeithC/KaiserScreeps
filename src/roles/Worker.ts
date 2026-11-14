/* eslint-disable @typescript-eslint/no-unused-vars */
import { CreepExtra } from 'Creep';
import { some } from 'lodash';
import { RoomExtra } from 'Room';

import { Build, Mine, Repair, Transfer, UpgradeController } from 'tasks';
import { Retire } from 'tasks/Retire';
import { CreepTask } from 'tasks/types';
import { Filters, MakeBody } from 'utils/Collections';
import { BodyCost, TryCollectFromAdjacent } from 'utils/CreepUtils';
import { CreatePendingRepairs, RepairPrioritySelection } from 'utils/RepairUtils';
import { CreepRoleBase, CreepRole } from './Role';

export class Worker extends CreepRoleBase implements CreepRole {
  readonly priority: number = 10;
  readonly groupName = 'Workers';
  readonly roleName: string = 'Worker';

  PossibleBodies = [
    MakeBody([WORK, 10], [CARRY, 7], [MOVE, 9]), // 1800
    MakeBody([WORK, 6], [CARRY, 7], [MOVE, 7]), // 1300
    MakeBody([WORK, 2], [CARRY, 4], [MOVE, 3]), // 550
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
    return this.IsRoleUnderRoomQuota(room);
  }

  MaintainAssignedRoom(creep: CreepExtra): CreepTask | null {
    // Main task is to prevent the controller from downgrading
    const maintain = UpgradeController.maintain(creep);
    if (maintain) return maintain;

    // Secondary task is to resupply the spawns/extensions
    const spawnSupply = Transfer.supply(creep, creep.AssignedRoom.SpawnsOrExtensions);
    if (spawnSupply) return spawnSupply;

    // Or refill towers needing energy that aren't next to a miner
    const towers = creep.AssignedRoom.find(FIND_MY_STRUCTURES, {
      filter: (st): st is StructureTower =>
        Filters.StructureTower(st) &&
        st.isActive() &&
        !(st.pos.findInRange(creep.AssignedRoom.GetAssignedCreepsOfRoleGroup('Miners') ?? [], 1).length > 0),
    });
    const towerSupply = Transfer.supply(
      creep,
      towers.filter(st => st.store.getFreeCapacity(RESOURCE_ENERGY) >= 100),
    );
    if (towerSupply) return towerSupply;

    // Or refill the terminal with a base amount of energy
    const terminal = creep.AssignedRoom.terminal;
    if (terminal && terminal.isActive() && terminal.store.getUsedCapacity(RESOURCE_ENERGY) <= 20_000)
      return new Transfer(terminal);

    // Or refill lab energy
    const labs: StructureLab[] = creep.AssignedRoom.find(FIND_MY_STRUCTURES, {
      filter: s => Filters.StructureLab(s) && s.isActive() && s.store.getFreeCapacity(RESOURCE_ENERGY) > 0,
    });
    for (const lab of labs) return new Transfer(lab);

    // Or do construction
    const construction = this.NearestConstruction(creep);
    if (construction) return construction;

    const repair = this.NearestRepair(creep);
    if (repair) return repair;

    // Leftover energy goes to controller upgrading
    if (creep.AssignedRoom.controller) {
      const upgrade = UpgradeController.upgrade(creep);
      if (upgrade) return upgrade;
    }

    return null;
  }

  ShouldRetire(creep: CreepExtra): boolean {
    return some(
      creep.AssignedRoom.FlatMapOverRoomsInClaimedArea(r =>
        r instanceof Room ? [r.find(FIND_SOURCES_ACTIVE).length > 0] : [false],
      ),
    );
  }

  WorkersMineBelowMinerBodyTotalCost = 1000;
  DesiredStorageTasks = 2;
  RetireEnabled = true;
  RetireWhenIdleFor = 30;
  SelectNextTask(creep: CreepExtra): CreepTask | null {
    const storage = creep.AssignedRoom.storage;
    const storageLow =
      storage !== undefined &&
      storage.store.getUsedCapacity(RESOURCE_ENERGY) < creep.AssignedRoom.StorageWartimeEnergyBuffer;

    // ------ SUPPLY ------
    if (storage && (creep.HasNonEnergy || (creep.HasEnergy && storageLow))) {
      // Need to store resources
      const store = Transfer.stash(creep, storage);
      if (store) return store;
    }

    if (creep.HasEnergy) {
      const spend = this.WorkerSpendingTask(creep);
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

    // Didn't need or Can't find, gathering or spending task

    // Log a warning if we found nothing to do
    // Ignore the warning if all the sources are out of energy, as
    // that can cause it to spam when everything is running at peak efficiency
    if (this.ShouldRetire(creep)) {
      this.log.warn('No task is available despite active energy sources.', {
        '<creep>': creep,
        idle: creep.LifetimeIdle,
      });
      const retirement = this.ConsiderRetirement(creep);
      if (retirement) return retirement;
    }

    return null;
  }

  ConsiderRetirement(creep: CreepExtra, idleTime = this.RetireWhenIdleFor): Retire | null {
    const spawn = creep.AssignedRoom.SpawnsOrExtensions.filter(Filters.StructureSpawn).pop();
    if (!(spawn && this.RetireEnabled && creep.LifetimeIdle > idleTime)) return null;
    const remaining = this.GetRoomCreepsInRole(creep.AssignedRoom).filter(
      worker => !(worker.currentTask instanceof Retire),
    );
    if (remaining.length <= this.GetRoomQuota(creep.AssignedRoom)) return null;
    return new Retire(spawn);
  }

  public WorkerSpendingTask(creep: CreepExtra): CreepTask | null {
    const haulers = creep.AssignedRoom.GetAssignedCreepsOfRole('Hauler').length;

    if (haulers === 0) {
      const spawnSupply = Transfer.supply(creep, creep.AssignedRoom.SpawnsOrExtensions);
      if (spawnSupply) return spawnSupply;
    }

    const maintain = UpgradeController.maintain(creep);
    if (maintain) return maintain;

    if ((creep.AssignedRoom.controller?.level ?? 0) >= 3) {
      const repair = this.NearestRepair(creep);
      if (repair) return repair;
    }

    const construction = this.NearestConstruction(creep);
    if (construction) return construction;

    const upgrade = UpgradeController.upgrade(creep);
    if (upgrade) return upgrade;

    return null;
  }

  private NearestConstruction(creep: CreepExtra): Build | null {
    return Build.nearestPriority(
      creep,
      creep.colony.FlatMapOverWorkableRooms(room => room.find(FIND_MY_CONSTRUCTION_SITES)),
    );
  }

  private NearestRepair(creep: CreepExtra): Repair | null {
    const groups: RepairPrioritySelection[] = [];
    const pendingRooms = creep.colony.FlatMapOverWorkableRooms(room => {
      if (room.controller?.my && room.find(FIND_MY_STRUCTURES, { filter: Filters.StructureTower }).length > 0)
        return [];
      return [{ room, pending: CreatePendingRepairs(room) }];
    });
    for (const { room, pending } of pendingRooms) {
      pending.priorities.forEach((priority, index) => {
        const candidates = pending.candidates.filter(structure =>
          priority.allowedStructures.includes(structure.structureType),
        );
        const selection = priority.callback(room, candidates);
        groups[index] ??= { repairs: [], maxWorkers: selection.maxWorkers };
        groups[index].repairs.push(...selection.repairs);
      });
    }
    const inProgress = [...creep.colony.AssignedTasks(Repair, creep)];
    for (const group of groups) {
      const repair = Repair.nearestInGroup(creep, group, inProgress);
      if (repair) return repair;
    }
    return null;
  }
}
