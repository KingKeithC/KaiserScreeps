/* eslint-disable @typescript-eslint/no-unused-vars */
import { Colony } from 'Colony';
import { GetRandomName, RESOURCES_NON_ENERGY } from 'Data';
import { Build, Mine, Repair, Retire, TargetTask } from 'tasks';
import { Transfer } from 'tasks/Transfer';
import { CreepTask } from 'tasks/types';
import { Filters, MakeBody, Sorts } from 'utils/Collections';
import { TryCollectFromAdjacent, TryTransferToAdjacent } from 'utils/CreepUtils';
import { Logger } from 'utils/Logger';
import { CreatePendingRepairs, RepairPrioritySelection } from 'utils/RepairUtils';
import { FirstBodyByEnergyCapacity } from 'utils/RoomUtils';

export interface CreepRole {
  readonly roleName: string;
  readonly groupName: string;
  readonly priority: number; // Lower means higher priority

  toString(): string;
  TickCreep(creep: Creep): void;

  StartOfTick(): void; // Called at the start of the tick, before ticking rooms.
  RoomTickStart(room: Room): void; // Called before ticking the creeps in the room.
  RoomTickEnd(room: Room): void; // Called after ticking the creeps in the room.
  EndOfTick(): void; // Called at the end of the tick, after ticking rooms.

  GetNewCreepName(room: Room): string; // Return a new name for a newly spawned creep.
  GetNewCreepBody(room: Room): BodyPartConstant[]; // Return a new body for creeps of this role. See also https://screepspl.us/services/creep-calculator/
  SelectNextTask(creep: Creep): CreepTask | null; // Given a creep who just finished a task, find a new task for them.

  GetGlobalQuota(): number | undefined;
  GetRoomQuota(room: Room): number;

  GetGlobalCreepsInRole(): Creep[]; // Get all creeps assigned to this role in the colony
  GetRoomCreepsInRole(room: Room): Creep[]; // Get all creeps  assigned to this role in the room

  IsSpawnNeeded(room: Room): boolean; // Decide if a spawn is needed for a room.
  OnSpawnScheduled(room: Room, name: string): void; // Run after a creep is started spawning.
  OnSpawn(creep: Creep): void; // Run on the first tick after a creep is spawned.
  OnCleanup(room: Room, creepName: string, creepMemory: CreepMemory): void;
}

export interface RoleClass<Role extends CreepRole = CreepRole> {
  readonly name: Role['roleName'];
  readonly roleName: Role['roleName'];
  readonly groupName: Role['groupName'];
  readonly priority: Role['priority'];
  readonly prototype: Role;
  new (colony: Colony): Role;
}

export abstract class CreepRoleBase {
  readonly roleName: string;
  readonly groupName: string;
  readonly priority: number;

  // Must be supplied by derived roles.
  abstract GetNewCreepBody(room: Room): BodyPartConstant[];
  abstract SelectNextTask(creep: Creep): CreepTask | null;
  abstract GetMinQuota(room: Room): number;

  /**
   *
   * Returns true if the room should try to spawn this role.
   *
   * @param room The room in which to check if a spwan is needed.
   */
  abstract IsSpawnNeeded(room: Room): boolean;

  // Init
  protected readonly log: Logger<CreepRoleBase> = new Logger(this, { formatArgs: { '<role>': this } });
  constructor(public readonly colony: Colony) {
    const roleClass = this.constructor as RoleClass;
    this.roleName = roleClass.roleName;
    this.groupName = roleClass.groupName;
    this.priority = roleClass.priority;
  }

  // Defaults

  GetGlobalQuota(): number | undefined {
    return undefined;
  }

  get name(): string {
    return this.roleName;
  }

  toString(): string {
    return `[role ${this.roleName}]`;
  }

  protected QuotaOverride(room: Room, current: number): number | undefined {
    const overridenQuota = (room.memory.roleLimits ??= {})[this.roleName];
    if (overridenQuota !== undefined) {
      this.log.warn('Quota overridden.', { '<room>': room, current, overridenQuota });
    }
    return overridenQuota;
  }

  GetRoomQuota(room: Room): number {
    const quota = this.GetMinQuota(room);
    return this.QuotaOverride(room, quota) ?? quota;
  }

  private cachedGlobalCreepsInRoleTime = 0;
  private cachedGlobalCreepsInRole?: Creep[];
  GetGlobalCreepsInRole(): Creep[] {
    if (Game.time !== this.cachedGlobalCreepsInRoleTime) {
      this.cachedGlobalCreepsInRoleTime = Game.time;
      this.cachedGlobalCreepsInRole = undefined;
    }
    return (this.cachedGlobalCreepsInRole ??= Array.from(this.colony.MyCreeps).filter(
      Filters.CreepMemoryRoleName(this.roleName),
    ));
  }

  private cachedRoomCreepsInRole: Record<string, Creep[] | undefined> = {};
  private cachedRoomCreepsInRoleTime: Record<string, number> = {};
  GetRoomCreepsInRole(room: Room): Creep[] {
    const roomName = room.name;
    if (Game.time !== this.cachedRoomCreepsInRoleTime[roomName]) {
      this.cachedRoomCreepsInRoleTime[roomName] = Game.time;
      this.cachedRoomCreepsInRole[roomName] = undefined;
    }
    return (this.cachedRoomCreepsInRole[roomName] ??= room.GetAssignedCreepsOfRole(this.roleName));
  }

  GetNewCreepName(room: Room): string {
    return GetRandomName();
  }
  OnCleanup(room: Room, creepName: string, creepMemory: CreepMemory): void {
    return;
  }
  OnSpawn(creep: Creep): void {
    return;
  }
  OnSpawnScheduled(room: Room, name: string): void {
    return;
  }
  RoomTickEnd(room: Room): void {
    return;
  }
  RoomTickStart(room: Room): void {
    return;
  }
  TickCreep(creep: Creep): void {
    return;
  }
  EndOfTick(): void {
    return;
  }
  StartOfTick(): void {
    return;
  }

  // Extra utilities
  RallyDistance = 2;

  Searches = {
    AttackNearestStructure: (pos: RoomPosition) => pos.lookFor(LOOK_STRUCTURES),
    AttackCreeps: (pos: RoomPosition) => pos.findInRange(FIND_HOSTILE_CREEPS, 3),
    HealAllies: (pos: RoomPosition) => pos.findInRange(FIND_MY_CREEPS, 3, { filter: Filters.Damaged }),
    RalliedAllies: (pos: RoomPosition) => pos.findInRange(this.GetGlobalCreepsInRole(), this.RallyDistance + 1),
  } as const;

  GetFirstAvailableBodyWithZygote(
    potentialBodies: BodyPartConstant[][],
    room: Room,
    zygote: BodyPartConstant[],
    emergencySpawnTimer?: number,
  ): BodyPartConstant[] {
    if (emergencySpawnTimer && Game.time - room.LastSpawnTick(this.roleName) > emergencySpawnTimer) return zygote;
    const body = FirstBodyByEnergyCapacity(room, ...potentialBodies, zygote);
    if (body) return body;
    else return zygote;
  }

  /**
   * Return true if living amount of creeps is under the desired amount of creeps.
   *
   * Will result in periodic quota changes if the role is configured to use them.
   *
   * @param room The room in which to check the quota.
   * @returns True if the room needs
   */
  IsRoleUnderRoomQuota(room: Room): boolean {
    const quota = this.GetRoomQuota(room);
    return quota > 0 && this.GetRoomCreepsInRole(room).length < quota;
  }

  IsRoleUnderGlobalQuota(): boolean {
    const globalQuota = this.GetGlobalQuota();
    if (!globalQuota || globalQuota === 0) return true;
    return this.GetGlobalCreepsInRole().length < globalQuota;
  }

  HealHurtAlliesOrSelf(creep: Creep): ScreepsReturnCode {
    // Heal whoever in range is the most hurt
    const hurtAllies = this.Searches.HealAllies(creep.pos);
    for (const ally of hurtAllies.sort(Sorts.StructureHitsRatioAsc))
      if (ally && creep.pos.isNearTo(ally)) return creep.heal(ally);
      else if (ally) return creep.rangedHeal(ally);
    if (Filters.Damaged(creep)) return creep.heal(creep);
    return ERR_NOT_FOUND;
  }

  AttackWeakestAdjacentEnemy(creep: Creep): ScreepsReturnCode {
    const closeEnemies = creep.pos
      .findInRange(FIND_HOSTILE_CREEPS, 1, { filter: Filters.Damaged })
      .sort(Sorts.StructureHitsRatioAsc);
    for (const enemy of closeEnemies) if (enemy && creep.attack(enemy) === OK) return OK;
    return ERR_NOT_FOUND;
  }

  RangedAttackWeakestHittableEnemy(creep: Creep): ScreepsReturnCode {
    const closeEnemies = creep.pos
      .findInRange(FIND_HOSTILE_CREEPS, 3, { filter: Filters.Damaged })
      .sort(Sorts.StructureHitsRatioAsc);
    for (const enemy of closeEnemies) if (enemy && creep.rangedAttack(enemy) === OK) return OK;
    return ERR_NOT_FOUND;
  }

  AttackOrHeal(creep: Creep): ScreepsReturnCode {
    if (creep.getActiveBodyparts(ATTACK) > 0) if (this.AttackWeakestAdjacentEnemy(creep) === OK) return OK;
    if (creep.getActiveBodyparts(RANGED_ATTACK) > 0) if (this.RangedAttackWeakestHittableEnemy(creep) === OK) return OK;
    if (creep.getActiveBodyparts(HEAL) > 0) if (this.HealHurtAlliesOrSelf(creep) === OK) return OK;
    return ERR_NOT_FOUND;
  }

  AmbientWorkerTransfers(creep: Creep): boolean {
    if (TryTransferToAdjacent(creep, creep.NearbySpawnsOrExtensions, [RESOURCE_ENERGY]) === OK) return true;
    if (TryCollectFromAdjacent(creep, creep.NearbyContainers) === OK) return true;
    if (TryCollectFromAdjacent(creep, creep.NearbyLinkReceivers) === OK) return true;
    if (TryCollectFromAdjacent(creep, creep.NearbyDroppedResources) === OK) return true;
    if (TryCollectFromAdjacent(creep, creep.NearbyTombstones) === OK) return true;
    if (creep.NearbyUsableStorage && TryCollectFromAdjacent(creep, [creep.NearbyUsableStorage]) === OK) return true;
    return false;
  }

  TowerNotNearMinersAndNeedingEnergy(creep: Creep, minFreepCapacity = 100): Transfer | null {
    const towers = creep.AssignedRoom.Towers.filter(
      st =>
        st.isActive() &&
        !(st.pos.findInRange(creep.AssignedRoom.GetAssignedCreepsOfRoleGroup('Miners') ?? [], 1).length > 0),
    );
    const towerSupply = Transfer.supply(
      creep,
      towers.filter(st => st.store.getFreeCapacity(RESOURCE_ENERGY) >= minFreepCapacity),
    );
    if (towerSupply) return towerSupply;
    return null;
  }

  CollectFromMiner(creep: Creep): CreepTask | null {
    const miners = creep.AssignedRoom.GetAssignedCreepsOfRole('Miner').filter(m => m.UsedCapacity() > 0);
    for (const miner of miners) {
      const task = Transfer.collect(creep, miner);
      if (task) return task;
    }
    return null;
  }

  SelectGatherTask(creep: Creep): CreepTask | null {
    if (creep.IsFull) return null;
    const minSearchAmount = Math.min(creep.FreeCapacity(), 250);
    let gather: CreepTask | null = Transfer.supply(creep, { collect: [RESOURCE_ENERGY], minAmount: minSearchAmount });
    gather ??= Transfer.supply(creep, { collect: [RESOURCE_ENERGY] });
    gather ??= Transfer.supply(creep, { collect: RESOURCES_NON_ENERGY });

    // Haulers already check this separately, so don't check it again
    if (creep.role.roleName !== 'Hauler') gather ??= Transfer.fromStorage(creep.AssignedRoom, 0);

    gather ??= this.CollectFromMiner(creep);
    if (creep.getActiveBodyparts(WORK) > 0) gather ??= Mine.anyUnfilled(creep.AssignedRoom);
    if (gather) return gather;
    return null;
  }

  SelectStashNonEnergyTask(creep: Creep, storage = creep.AssignedRoom.storage): CreepTask | null {
    if (!storage) return null;
    if (!creep.HasNonEnergy || creep.IsEmpty) return null;
    if (storage.store.getFreeCapacity() === 0) return null;
    return Transfer.stash(creep, storage);
  }

  SelectHaulerTask(creep: Creep): CreepTask | null {
    // Store any non-energy resources first
    const store = this.SelectStashNonEnergyTask(creep);
    if (store) return store;

    if (creep.HasEnergy) {
      // Resupply the spawns/extensions
      const spawnSupply = Transfer.supply(creep, creep.AssignedRoom.SpawnsOrExtensions);
      if (spawnSupply) return spawnSupply;

      // Or refill towers needing energy that aren't next to a miner
      const tower = this.TowerNotNearMinersAndNeedingEnergy(creep);
      if (tower) return tower;

      // Or refill the terminal with a base amount of energy
      const terminal = creep.AssignedRoom.terminal;
      if (terminal && terminal.isActive() && terminal.store.getUsedCapacity(RESOURCE_ENERGY) <= 20_000)
        return new Transfer(terminal);

      // Or refill lab energy
      const labs = creep.AssignedRoom.Labs.filter(
        lab => lab.isActive() && lab.store.getFreeCapacity(RESOURCE_ENERGY) > 0,
      );
      for (const lab of labs) return new Transfer(lab);

      // // or transfer to a worker
      // const workerNeedingEnergy = Transfer.supply(
      //   creep,
      //   creep.AssignedRoom.GetAssignedCreepsOfRole('Worker').filter(c => c.FreeCapacity() > 0),
      // );
      // if (workerNeedingEnergy) return workerNeedingEnergy;

      // Leftover energy or resources can be stored
      const storeTask = Transfer.stash(creep);
      if (storeTask) return storeTask;
    }

    if (!creep.IsFull) {
      let gather;

      // Prioritize gathering from storage when spawns need energy
      if (creep.AssignedRoom.energyAvailable < creep.AssignedRoom.energyCapacityAvailable)
        gather = Transfer.fromStorage(creep.AssignedRoom, 0);

      // Otherwise, prioritize LinkReceivers
      if (!gather) {
        const linkReceiver = creep.AssignedRoom.LinkReceivers.find(
          link => link.isActive() && link.store.getFreeCapacity(RESOURCE_ENERGY) > 0,
        );
        if (linkReceiver) gather = Transfer.collect(creep, linkReceiver);
      }

      // Or the generic gathering task if nothing else
      gather ??= this.SelectGatherTask(creep);
      if (gather) return gather;
    }

    return null;
  }

  NearestConstruction(creep: Creep): Build | null {
    return Build.nearestPriority(
      creep,
      creep.colony.FlatMapOverWorkableRooms(room => room.MyConstructionSites),
    );
  }

  NearestRepair(creep: Creep): Repair | null {
    const groups: RepairPrioritySelection[] = [];
    const pendingRooms = creep.colony.FlatMapOverWorkableRooms(room => {
      if (room.controller?.my && room.Towers.length > 0) return [];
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

  RetireEnabled = false;
  RetireWhenIdleFor = 30;
  ConsiderRetirement(creep: Creep, idleTime = this.RetireWhenIdleFor): Retire | null {
    const spawn = creep.AssignedRoom.SpawnsOrExtensions.filter(Filters.StructureSpawn).pop();
    if (!(spawn && this.RetireEnabled && creep.LifetimeIdle > idleTime)) return null;
    const remaining = this.GetRoomCreepsInRole(creep.AssignedRoom).filter(
      worker => !(worker.currentTask instanceof Retire),
    );
    if (remaining.length <= this.GetRoomQuota(creep.AssignedRoom)) return null;
    return new Retire(spawn);
  }
}
