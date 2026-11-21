import { flatten, range, unique } from 'lodash';
import type { Colony } from 'Colony';
import { Colours, INVADER_USERNAME } from 'Data';
import type { CreepRole } from 'roles/Role';
import { Mine, UpgradeController } from 'tasks';
import type { CreepTask, TaskClass } from 'tasks/types';
import {
  AssignedTasksWithEntity,
  DeserializeRoomPosition,
  Filters,
  FmtRatios,
  LerpColour,
  SerializeRoomPosition,
  Sorts,
  TasksOfEntities,
} from 'utils/Collections';
import { BodyCost } from 'utils/CreepUtils';
import { Logger } from 'utils/Logger';
import {
  CreatePendingRepairs,
  FindHighestPriorityRepairGroup,
  PendingRepairs as PendingRepairCollection,
} from 'utils/RepairUtils';
import {
  FormatHostileInfos,
  GetHostileInfo,
  GetMinesForRoom,
  GetMiningPositions,
  HostileInfo,
  IsAHighway,
  MiningPosition,
} from 'utils/RoomUtils';

declare const global: { Colony: Colony };

const roomQueryCacheKey = Symbol('roomQueryCache');

// Per-tick state; game objects are rebuilt each tick, so this never outlives one.
interface RoomQueryCache {
  tick: number;
  log?: Logger<Room>;
  hostiles?: Creep[];
  myConstructionSites?: ConstructionSite[];
  damagedStructures?: AnyStructure[];
  towers?: StructureTower[];
  labs?: StructureLab[];
  assignedCreeps?: Creep[];
  assignedCreepsOfRole: { [roleName: CreepRole['roleName']]: Creep[] };
  assignedCreepsOfRoleGroup: { [roleGroupName: CreepRole['groupName']]: Creep[] };
  workableClaimedRooms: Room[];
  workableClaimedSources?: (Id<Source> | Id<StructureExtractor>)[];
  structuresCostMatrix?: CostMatrix;
  creepsCostMatrix?: CostMatrix;
  costMatrixIsStale: boolean;
  spawnsOrExtensions?: (StructureExtension | StructureSpawn)[];
  containers?: StructureContainer[];
  pendingRepairs?: PendingRepairCollection;
  eventsAccumulated: boolean;
  spawnBlocked: boolean;
}

const PATHFINDING_PARAMS = {
  RoadCost: 1,
  WalkableCost: 2,
  SwampCost: 3,
  ExitCost: 5,
  SourceRadius: 3, // The radius around each source to apply a bias
  SourceBiasMax: 5, // Start biasing at Sources with this cost (since sources are unwalkable so only applies for Radius >= 1 )
  SourceBiasMin: 3, // Do not bias lower than this cost around Sources
  SourceBiasFalloff: 1, // Decrease the cost by this much per additional radius
  Unwalkable: 0xff,
};

interface SpawnableRoleDetails {
  role: CreepRole;
  name: string;
  body: BodyPartConstant[];
  available: number;
  needed: number;
  roomQuota: number;
  roomCount: number;
  timeSinceLastSpawn: number;
  globalQuota?: number;
  globalCount: number;
}

function roomQueryCache(room: Room): RoomQueryCache {
  const cachedRoom = room as Room & { [roomQueryCacheKey]?: RoomQueryCache };
  if (cachedRoom[roomQueryCacheKey]?.tick !== Game.time)
    cachedRoom[roomQueryCacheKey] = {
      tick: Game.time,
      assignedCreepsOfRole: {},
      assignedCreepsOfRoleGroup: {},
      workableClaimedRooms: [],
      costMatrixIsStale: false,
      eventsAccumulated: false,
      spawnBlocked: false,
    };
  return cachedRoom[roomQueryCacheKey];
}

declare global {
  interface Room {
    readonly colony: Colony;
    readonly log: Logger<Room>;
    readonly AssignedCreeps: Creep[];
    readonly WorkableClaimedRooms: Room[];
    // This room plus the claimed rooms it works, by name.
    readonly WorkableAreaRoomNames: string[];
    readonly ClaimedByOtherRoomsInThisColony: string[];
    readonly HostilesByRoom: [string | Room, Creep[]][];
    readonly StructuresCostMatrix: CostMatrix;
    readonly CreepsCostMatrix: CostMatrix;
    readonly PathfindingParams: typeof PATHFINDING_PARAMS;
    CostMatrixIsStale: boolean;
    readonly WorkableClaimedMiningPositions: [Room | string, MiningPosition[]][];
    readonly WorkableClaimedSources: (Id<Source> | Id<StructureExtractor>)[];
    readonly SpawnsOrExtensions: (StructureExtension | StructureSpawn)[];
    readonly Containers: StructureContainer[];
    readonly ConstructionSites: ConstructionSite[];
    readonly ClaimedContainers: StructureContainer[];
    readonly ClaimedRepairs: AnyStructure[];
    readonly PendingRepairs: PendingRepairCollection;
    readonly PendingRepairGroup: ReturnType<typeof FindHighestPriorityRepairGroup>;
    readonly LinkReceivers: StructureLink[];
    readonly LinkSenders: StructureLink[];
    GetAssignedCreepsOfRole(...roleNames: string[]): Creep[];
    GetAssignedCreepsOfRoleGroup(roleGroupName: string): Creep[];
    /** Pass `excluding` to omit a creep's own (possibly just-completed) task from the results. */
    AssignedTasks<Task extends CreepTask = CreepTask>(
      taskClass?: TaskClass<Task>,
      excluding?: Creep,
    ): IterableIterator<Task>;
    AssignedTasksWithCreep<Task extends CreepTask = CreepTask>(
      taskClass?: TaskClass<Task>,
      excluding?: Creep,
    ): IterableIterator<[Creep, Task]>;
    OnClaimBecomesHostile(disowned: Room | string): void;
    OnClaimBecomesSelfSufficient(room: Room): void;
    ClearStructureDependentData(): void;
    /** Positions next to Sources/Extractors that are not the target of any other miners in the colony. */
    AvailableMiningSources(excluding?: Creep): MiningPosition[];
    /** Unoccupied positions next to Sources/Extractors. Positions may already have miners allocated to them. */
    UnfilledMiningPositions(): MiningPosition[];
    MapWithRoomsInClaimedArea<T>(mapper: (r: Room | string) => T, includeMainRoom?: boolean): [Room | string, T][];
    FlatMapOverRoomsInClaimedArea<E>(mapper: (r: Room | string) => E[], includeMainRoom?: boolean): E[];
    CleanupDeadCreeps(): void;
    AcumulateEvents(): void;
    RunCreeps(): void;
    RunTowers(): void;
    RunLinks(): void;
    DrawVisuals(): void;
    SendLink(sender: StructureLink, receiver: StructureLink): void;
    ReportHostiles(): void;
    GetSpawnableRoles(): SpawnableRoleDetails[];
    CheckSpawns(): void;
    TrySpawnRole(role: CreepRole, name: string, body: BodyPartConstant[]): boolean;
    RoomStateReport(): string;
    DrawRepairOverlay(): void;
    DrawCostMatrixOverlay(): void;
    TickTower(tower: StructureTower, hostiles: Creep[], weakestFriendly?: Creep): void;
    BuildRoads(): void;
    DrawPathOverlay(): void;
    PathCost(
      ownedRoomCost: number,
      claimedRoomCost: number,
      highwayRoomCost: number,
      neutralRoomCost: number,
      allyRoomCost: number,
      rivalRoomCost: number,
      invaderRoomCost: number,
      neverVisitedCost?: number,
    ): number;
    ClaimedNearby: string[];
    readonly EnableVisuals: boolean;
    readonly Hostiles: Creep[];
    readonly MyConstructionSites: ConstructionSite[];
    readonly DamagedStructures: AnyStructure[];
    readonly Towers: StructureTower[];
    readonly Labs: StructureLab[];
    readonly HostileStructuresByOwner: Record<Owner['username'], AnyOwnedStructure[]>;
    readonly HostileInfo: HostileInfo[];
    readonly Ramparts: StructureRampart[];
    readonly Roads: StructureRoad[];
    LastSpawnTick(roleName: string): number;
    SetLastSpawnTick(roleName: string, value: number): void;
    Mines: NonNullable<RoomMemory['mines']>;
    LastVisited: RoomMemory['lastVisited'];
    HasController: NonNullable<RoomMemory['hasController']>;
    NumberOfSources: NonNullable<RoomMemory['numberOfSources']>;
    Status: NonNullable<RoomMemory['status']>;
    DescribeExits: RoomMemory['describeExits'];
    Owner: RoomMemory['owner'];
    Reservation: RoomMemory['reservation'];
    Mineral: RoomMemory['mineral'];
    Deposit: RoomMemory['deposit'];
    ScoutedHostiles: NonNullable<RoomMemory['hostiles']>;
    ScoutedFromOutpost: RoomMemory['scoutedFromOutpost'];
    DistFromOutpost: RoomMemory['distFromOutpost'];
    MinHostilesForResponse: NonNullable<RoomMemory['minHostilesForResponse']>;
    StoreOverUpgrade: NonNullable<RoomMemory['storeOverUpgrade']>;
    EnableRepairOverlay: NonNullable<RoomMemory['enableRepairOverlay']>;
    AttackHostiles: NonNullable<RoomMemory['attackHostiles']>;
    DisableWarriors: NonNullable<RoomMemory['disableWarriors']>;
    DisableTowers: NonNullable<RoomMemory['disableTowers']>;
    DisableTowerAttacks: NonNullable<RoomMemory['disableTowerAttacks']>;
    TowerAttackRange: NonNullable<RoomMemory['towerAttackRange']>;
    TowerCriticalSupplyRatio: NonNullable<RoomMemory['towerCriticalSupplyRatio']>;
    HostileNotificationThreshold: NonNullable<RoomMemory['hostileNotificationThreshold']>;
    StorageWartimeEnergyBuffer: NonNullable<RoomMemory['storageWartimeEnergyBuffer']>;
    LinkGroups: NonNullable<RoomMemory['linkGroups']>;
    EnableCostMatrixOverlay: NonNullable<RoomMemory['enableCostMatrixOverlay']>;
    ForeverRepairs: NonNullable<RoomMemory['foreverRepair']>;
    EventCounts: NonNullable<RoomMemory['eventCounts']>;
    EventAmounts: NonNullable<RoomMemory['eventAmounts']>;
    EnablePathOverlay: NonNullable<RoomMemory['enablePathOverlay']>;
  }
}

Object.defineProperties(Room.prototype, {
  ClaimedNearby: {
    configurable: true,
    get(this: Room): string[] {
      return (this.memory.claimedNearby ??= []);
    },
    set(this: Room, value: string[]) {
      this.memory.claimedNearby = unique(value);
    },
  },
  EnableVisuals: {
    configurable: true,
    get(this: Room): boolean {
      if (this.memory.enableVisuals === false) return false;
      return Game.time - (this.memory.lastViewed ?? 0) <= 10;
    },
  },
  Hostiles: {
    configurable: true,
    get(this: Room): Creep[] {
      return (roomQueryCache(this).hostiles ??= this.find(FIND_HOSTILE_CREEPS));
    },
  },
  MyConstructionSites: {
    configurable: true,
    get(this: Room): ConstructionSite[] {
      return (roomQueryCache(this).myConstructionSites ??= this.find(FIND_MY_CONSTRUCTION_SITES));
    },
  },
  DamagedStructures: {
    configurable: true,
    get(this: Room): AnyStructure[] {
      return (roomQueryCache(this).damagedStructures ??= this.find(FIND_STRUCTURES, { filter: Filters.Damaged }));
    },
  },
  Towers: {
    configurable: true,
    get(this: Room): StructureTower[] {
      return (roomQueryCache(this).towers ??= this.find(FIND_MY_STRUCTURES, { filter: Filters.StructureTower }));
    },
  },
  Labs: {
    configurable: true,
    get(this: Room): StructureLab[] {
      return (roomQueryCache(this).labs ??= this.find(FIND_MY_STRUCTURES, { filter: Filters.StructureLab }));
    },
  },
  HostileStructuresByOwner: {
    configurable: true,
    get(this: Room): Record<Owner['username'], AnyOwnedStructure[]> {
      const structures: Record<string, AnyOwnedStructure[]> = {};
      for (const structure of this.find(FIND_HOSTILE_STRUCTURES)) {
        const owner = structure.owner?.username ?? '<none>';
        (structures[owner] ??= []).push(structure);
      }
      return structures;
    },
  },
  HostileInfo: {
    configurable: true,
    get(this: Room): HostileInfo[] {
      return GetHostileInfo(this);
    },
  },
  Ramparts: {
    configurable: true,
    get(this: Room): StructureRampart[] {
      return this.find(FIND_MY_STRUCTURES, { filter: Filters.StructureRampart });
    },
  },
  Roads: {
    configurable: true,
    get(this: Room): StructureRoad[] {
      return this.find(FIND_STRUCTURES, { filter: Filters.StructureRoad });
    },
  },
  LastSpawnTick: {
    configurable: true,
    value(this: Room, roleName: string): number {
      return ((this.memory.lastSpawnTick ??= {})[roleName] ??= 0);
    },
  },
  SetLastSpawnTick: {
    configurable: true,
    value(this: Room, roleName: string, value: number): void {
      (this.memory.lastSpawnTick ??= {})[roleName] = value;
    },
  },
  LastVisited: {
    configurable: true,
    get(this: Room): RoomMemory['lastVisited'] {
      return this.memory.lastVisited;
    },
    set(this: Room, value: RoomMemory['lastVisited']) {
      this.memory.lastVisited = value;
    },
  },
  HasController: {
    configurable: true,
    get(this: Room): RoomMemory['hasController'] {
      return (this.memory.hasController ??= this.controller !== undefined);
    },
    set(this: Room, value: RoomMemory['hasController']) {
      this.memory.hasController = value;
    },
  },
  NumberOfSources: {
    configurable: true,
    get(this: Room): RoomMemory['numberOfSources'] {
      return (this.memory.numberOfSources ??= this.find(FIND_SOURCES).length);
    },
    set(this: Room, value: RoomMemory['numberOfSources']) {
      this.memory.numberOfSources = value;
    },
  },
  Status: {
    configurable: true,
    get(this: Room): RoomMemory['status'] {
      return (this.memory.status ??= Game.map.getRoomStatus(this.name));
    },
    set(this: Room, value: RoomMemory['status']) {
      this.memory.status = value;
    },
  },
  DescribeExits: {
    configurable: true,
    get(this: Room): RoomMemory['describeExits'] {
      if (this.memory.describeExits === undefined) this.memory.describeExits = Game.map.describeExits(this.name);
      return this.memory.describeExits;
    },
    set(this: Room, value: RoomMemory['describeExits']) {
      this.memory.describeExits = value;
    },
  },
  Owner: {
    configurable: true,
    get(this: Room): RoomMemory['owner'] {
      return (this.memory.owner ??= this.controller?.owner?.username);
    },
    set(this: Room, value: RoomMemory['owner']) {
      this.memory.owner = value;
    },
  },
  Reservation: {
    configurable: true,
    get(this: Room): RoomMemory['reservation'] {
      return (this.memory.reservation ??= this.controller?.reservation);
    },
    set(this: Room, value: RoomMemory['reservation']) {
      this.memory.reservation = value;
    },
  },
  Mineral: {
    configurable: true,
    get(this: Room): RoomMemory['mineral'] {
      if (this.memory.mineral !== undefined) return this.memory.mineral;
      const minerals = this.find(FIND_MINERALS);
      if (minerals.length > 1)
        Logger.crit('Room has more than one mineral to harvest.', { '<room>': this, mineralCount: minerals.length });
      const mineral = minerals.pop();
      return (this.memory.mineral = mineral
        ? {
            id: mineral.id,
            density: mineral.density,
            mineralAmount: mineral.mineralAmount,
            mineralType: mineral.mineralType,
            ticksToRegeneration: mineral.ticksToRegeneration,
          }
        : undefined);
    },
    set(this: Room, value: RoomMemory['mineral']) {
      this.memory.mineral = value;
    },
  },
  Deposit: {
    configurable: true,
    get(this: Room): RoomMemory['deposit'] {
      if (this.memory.deposit !== undefined) return this.memory.deposit;
      const deposits = this.find(FIND_DEPOSITS);
      if (deposits.length > 1)
        Logger.crit('Room has more than one commodity deposit.', { '<room>': this, depositCount: deposits.length });
      const deposit = deposits.pop();
      return (this.memory.deposit = deposit
        ? {
            id: deposit.id,
            cooldown: deposit.cooldown,
            depositType: deposit.depositType,
            lastCooldown: deposit.lastCooldown,
            ticksToDecay: deposit.ticksToDecay,
          }
        : undefined);
    },
    set(this: Room, value: RoomMemory['deposit']) {
      this.memory.deposit = value;
    },
  },
  ScoutedHostiles: {
    configurable: true,
    get(this: Room): RoomMemory['hostiles'] {
      return (this.memory.hostiles ??= GetHostileInfo(this));
    },
    set(this: Room, value: RoomMemory['hostiles']) {
      this.memory.hostiles = value;
    },
  },
  ScoutedFromOutpost: {
    configurable: true,
    get(this: Room): RoomMemory['scoutedFromOutpost'] {
      return this.memory.scoutedFromOutpost;
    },
    set(this: Room, value: RoomMemory['scoutedFromOutpost']) {
      this.memory.scoutedFromOutpost = value;
    },
  },
  DistFromOutpost: {
    configurable: true,
    get(this: Room): RoomMemory['distFromOutpost'] {
      return this.memory.distFromOutpost;
    },
    set(this: Room, value: RoomMemory['distFromOutpost']) {
      this.memory.distFromOutpost = value;
    },
  },
  Mines: {
    configurable: true,
    get(this: Room): MiningPosition[] {
      return (this.memory.mines ??= GetMiningPositions(this));
    },
    set(this: Room, value: MiningPosition[]) {
      this.memory.mines = value;
    },
  },
  MinHostilesForResponse: {
    configurable: true,
    get(this: Room): number {
      return (this.memory.minHostilesForResponse ??= 2);
    },
  },
  StoreOverUpgrade: {
    configurable: true,
    get(this: Room): boolean {
      return (this.memory.storeOverUpgrade ??= true);
    },
  },
  EnableRepairOverlay: {
    configurable: true,
    get(this: Room): boolean {
      return (this.memory.enableRepairOverlay ??= false);
    },
    set(this: Room, value: boolean) {
      this.memory.enableRepairOverlay = value;
    },
  },
  AttackHostiles: {
    configurable: true,
    get(this: Room): boolean {
      return (this.memory.attackHostiles ??= true);
    },
    set(this: Room, value: boolean) {
      this.memory.attackHostiles = value;
    },
  },
  DisableWarriors: {
    configurable: true,
    get(this: Room): boolean {
      return (this.memory.disableWarriors ??= false);
    },
    set(this: Room, value: boolean) {
      this.memory.disableWarriors = value;
    },
  },
  DisableTowers: {
    configurable: true,
    get(this: Room): boolean {
      return (this.memory.disableTowers ??= false);
    },
    set(this: Room, value: boolean) {
      this.memory.disableTowers = value;
    },
  },
  DisableTowerAttacks: {
    configurable: true,
    get(this: Room): boolean {
      return (this.memory.disableTowerAttacks ??= false);
    },
    set(this: Room, value: boolean) {
      this.memory.disableTowerAttacks = value;
    },
  },
  TowerAttackRange: {
    configurable: true,
    get(this: Room): number {
      return (this.memory.towerAttackRange ??= 20);
    },
    set(this: Room, value: number) {
      this.memory.towerAttackRange = value;
    },
  },
  TowerCriticalSupplyRatio: {
    configurable: true,
    get(this: Room): number {
      return (this.memory.towerCriticalSupplyRatio ??= 0.75);
    },
    set(this: Room, value: number) {
      this.memory.towerCriticalSupplyRatio = value;
    },
  },
  HostileNotificationThreshold: {
    configurable: true,
    get(this: Room): number {
      return (this.memory.hostileNotificationThreshold ??= 2);
    },
    set(this: Room, value: number) {
      this.memory.hostileNotificationThreshold = value;
    },
  },
  StorageWartimeEnergyBuffer: {
    configurable: true,
    get(this: Room): number {
      return (this.memory.storageWartimeEnergyBuffer ??= 5000);
    },
  },
  LinkGroups: {
    configurable: true,
    get(this: Room): { [key: string]: Id<StructureLink>[] } {
      return (this.memory.linkGroups ??= {});
    },
    set(this: Room, value: { [key: string]: Id<StructureLink>[] }) {
      this.memory.linkGroups = value;
    },
  },
  EnableCostMatrixOverlay: {
    configurable: true,
    get(this: Room): boolean {
      return this.memory.enableCostMatrixOverlay ?? false;
    },
    set(this: Room, value: boolean) {
      this.memory.enableCostMatrixOverlay = value;
    },
  },
  ForeverRepairs: {
    configurable: true,
    get(this: Room): boolean {
      return (this.memory.foreverRepair ??= false);
    },
    set(this: Room, value: boolean) {
      this.memory.foreverRepair = value;
    },
  },
  EventCounts: {
    configurable: true,
    get(this: Room): { [key: string]: number } {
      return (this.memory.eventCounts ??= {});
    },
    set(this: Room, value: { [key: string]: number }) {
      this.memory.eventCounts = value;
    },
  },
  EventAmounts: {
    configurable: true,
    get(this: Room): { [key: string]: number } {
      return (this.memory.eventAmounts ??= {});
    },
    set(this: Room, value: { [key: string]: number }) {
      this.memory.eventAmounts = value;
    },
  },
  colony: {
    configurable: true,
    get(): Colony {
      return global.Colony;
    },
  },
  log: {
    configurable: true,
    get(this: Room): Logger<Room> {
      return (roomQueryCache(this).log ??= new Logger(this, { formatArgs: { '<room>': this } }));
    },
  },
  AssignedCreeps: {
    configurable: true,
    get(this: Room): Creep[] {
      const isAssignedToRoom = Filters.CreepMemoryRoomName(this.name);
      return (roomQueryCache(this).assignedCreeps ??= Array.from(this.colony.MyCreeps).filter(
        creep => !creep.spawning && isAssignedToRoom(creep),
      ));
    },
  },
  WorkableClaimedRooms: {
    configurable: true,
    get(this: Room): Room[] {
      const workable = roomQueryCache(this).workableClaimedRooms;
      if (workable.length > 0) return workable;
      const username = this.colony.username;

      for (const name of this.ClaimedNearby) {
        const roomMemory = Memory.rooms[name];

        if (name in Game.rooms) {
          const room = Game.rooms[name];
          if (room.controller === undefined || room.controller.owner === undefined) {
            // Neutral Room - safe to work
            workable.push(room);
            continue;
          } else if (username !== undefined && room.controller.owner.username === username) {
            //  My room
            if (room.find(FIND_MY_SPAWNS).length === 0) {
              // Not Self-Sufficient - keep working
              workable.push(room);
            } else {
              // Self-Sufficient - disown
              this.log.info('Claimed room is self-sufficient; removing claim.', { claimedRoomName: name });
              this.ClaimedNearby = this.ClaimedNearby.filter(cr => cr !== name);
              this.OnClaimBecomesSelfSufficient(room);
            }
            continue;
          } else if (username !== undefined && room.controller.owner.username !== username) {
            // Hostile Room
            this.log.crit('Claimed room is now hostile; removing claim.', {
              '<rate>': 10,
              claimedRoomName: name,
              newOwner: room.controller.owner.username,
            });
            this.ClaimedNearby = this.ClaimedNearby.filter(cr => cr !== name);
            this.OnClaimBecomesHostile(room);
            continue;
          }
        } else if (
          roomMemory !== undefined &&
          username !== undefined &&
          roomMemory.owner !== undefined &&
          roomMemory.owner !== username
        ) {
          // Hostile Room
          this.log.crit('Claimed room is not invisible, but reports say hostile; removing claim.', {
            '<rate>': 10,
            claimedRoomName: name,
            scoutingReportOwner: roomMemory.owner,
          });
          this.ClaimedNearby = this.ClaimedNearby.filter(cr => cr !== name);
          this.OnClaimBecomesHostile(name);
          continue;
        }
      }
      return workable;
    },
  },
  WorkableAreaRoomNames: {
    configurable: true,
    get(this: Room): string[] {
      return [this.name, ...this.WorkableClaimedRooms.map(room => room.name)];
    },
  },
  ClaimedByOtherRoomsInThisColony: {
    configurable: true,
    get(this: Room): string[] {
      const ret = new Set(this.colony.AllClaimedNearby);
      for (const claimed of this.ClaimedNearby) ret.delete(claimed);
      return Array.from(ret.values());
    },
  },
  HostilesByRoom: {
    configurable: true,
    get(this: Room): [string | Room, Creep[]][] {
      return this.MapWithRoomsInClaimedArea(mr => (mr instanceof Room ? mr.Hostiles : []), true);
    },
  },
  // Cached in memory, then deserialized once per tick.
  StructuresCostMatrix: {
    configurable: true,
    get(this: Room): CostMatrix {
      const state = roomQueryCache(this);
      if (state.structuresCostMatrix !== undefined) return state.structuresCostMatrix;

      const globallyCached = this.colony.GetStructureCostMatrix(this.name);
      if (globallyCached !== undefined) return (state.structuresCostMatrix = globallyCached);

      if (this.memory.pathfindingCostMatrix !== undefined)
        return (state.structuresCostMatrix = this.colony.SetStructureCostMatrix(
          this.name,
          PathFinder.CostMatrix.deserialize(this.memory.pathfindingCostMatrix),
        ));

      updateStructuresCostMatrix(this);
      const matrix = state.structuresCostMatrix;
      if (matrix === undefined) throw new Error('Cost Matrix was undefined after calling UpdateCostMatrix().');
      return matrix;
    },
  },
  CreepsCostMatrix: {
    configurable: true,
    get(this: Room): CostMatrix {
      const state = roomQueryCache(this);
      if (state.creepsCostMatrix) return state.creepsCostMatrix;

      // Start from the structures matrix
      const matrix = (state.creepsCostMatrix = this.StructuresCostMatrix.clone());

      // Blot out the positions of all creeps in the room
      for (const creep of this.find(FIND_CREEPS)) matrix.set(creep.pos.x, creep.pos.y, PATHFINDING_PARAMS.Unwalkable);

      // Don't bother saving the matrix since it's only valid for this tick
      return matrix;
    },
  },
  PathfindingParams: {
    configurable: true,
    get(): typeof PATHFINDING_PARAMS {
      return PATHFINDING_PARAMS;
    },
  },
  CostMatrixIsStale: {
    configurable: true,
    get(this: Room): boolean {
      return roomQueryCache(this).costMatrixIsStale;
    },
    set(this: Room, value: boolean) {
      roomQueryCache(this).costMatrixIsStale = value;
    },
  },
  WorkableClaimedMiningPositions: {
    configurable: true,
    get(this: Room): [Room | string, MiningPosition[]][] {
      const username = this.colony.username;
      return this.MapWithRoomsInClaimedArea(
        cr => (cr instanceof Room ? cr.Mines : username === undefined ? [] : GetMinesForRoom(cr, username)),
        true,
      );
    },
  },
  WorkableClaimedSources: {
    configurable: true,
    get(this: Room): (Id<Source> | Id<StructureExtractor>)[] {
      const state = roomQueryCache(this);
      if (state.workableClaimedSources === undefined) {
        const mineSources = this.WorkableClaimedMiningPositions.map(pair => pair[1].map(mp => mp.source));
        state.workableClaimedSources = unique(flatten(mineSources));
      }
      return state.workableClaimedSources;
    },
  },
  SpawnsOrExtensions: {
    configurable: true,
    get(this: Room): (StructureExtension | StructureSpawn)[] {
      const state = roomQueryCache(this);
      if (state.spawnsOrExtensions && state.spawnsOrExtensions.length > 0) return state.spawnsOrExtensions;
      return (state.spawnsOrExtensions = this.find(FIND_MY_STRUCTURES, { filter: Filters.StructureSpawnOrExtension }));
    },
  },
  Containers: {
    configurable: true,
    get(this: Room): StructureContainer[] {
      return (roomQueryCache(this).containers ??= this.find(FIND_STRUCTURES, { filter: Filters.StructureContainer }));
    },
  },
  ConstructionSites: {
    configurable: true,
    get(this: Room): ConstructionSite[] {
      let ret = [...this.MyConstructionSites];
      for (const claimed of this.WorkableClaimedRooms) ret = ret.concat(...claimed.MyConstructionSites);
      return ret;
    },
  },
  ClaimedContainers: {
    configurable: true,
    get(this: Room): StructureContainer[] {
      return this.FlatMapOverRoomsInClaimedArea(r => (typeof r === 'string' ? [] : r.Containers));
    },
  },
  ClaimedRepairs: {
    configurable: true,
    get(this: Room): AnyStructure[] {
      return this.FlatMapOverRoomsInClaimedArea(r => (r instanceof Room ? CreatePendingRepairs(r).candidates : []));
    },
  },
  PendingRepairs: {
    configurable: true,
    get(this: Room): PendingRepairCollection {
      return (roomQueryCache(this).pendingRepairs ??= CreatePendingRepairs(this));
    },
  },
  PendingRepairGroup: {
    configurable: true,
    get(this: Room) {
      return FindHighestPriorityRepairGroup(this, this.PendingRepairs);
    },
  },
  LinkReceivers: {
    configurable: true,
    get(this: Room): StructureLink[] {
      return getLinks(this, 'Receivers');
    },
  },
  LinkSenders: {
    configurable: true,
    get(this: Room): StructureLink[] {
      return getLinks(this, 'Senders');
    },
  },
  EnablePathOverlay: {
    configurable: true,
    get(this: Room): boolean {
      return (this.memory.enablePathOverlay ??= true);
    },
    set(this: Room, value: boolean) {
      this.memory.enablePathOverlay = value;
    },
  },
});

function getLinks(room: Room, groupName: 'Receivers' | 'Senders'): StructureLink[] {
  const links: StructureLink[] = [];
  for (const id of room.LinkGroups[groupName] ?? []) {
    const link = Game.getObjectById(id);
    if (!link || typeof link.isActive !== 'function') continue;
    links.push(link);
  }
  return links;
}

function notify(message: string): void {
  if (!('sim' in Game.rooms)) Game.notify(message);
}

Room.prototype.GetAssignedCreepsOfRole = function (this: Room, ...roleNames: string[]): Creep[] {
  if (roleNames.length === 0) return [];
  const cache = roomQueryCache(this).assignedCreepsOfRole;
  const ret: Creep[] = [];
  for (const roleName of roleNames) {
    if (!cache[roleName] || cache[roleName].length === 0)
      cache[roleName] = this.AssignedCreeps.filter(c => Filters.CreepRoleName(roleName)(c));
    ret.push(...cache[roleName]);
  }
  return ret;
};

Room.prototype.GetAssignedCreepsOfRoleGroup = function (this: Room, roleGroupName: string): Creep[] {
  const cache = roomQueryCache(this).assignedCreepsOfRoleGroup;
  return (cache[roleGroupName] ??= this.AssignedCreeps.filter(c => Filters.CreepRoleGroupName(roleGroupName)(c)));
};

Room.prototype.AssignedTasks = function* <Task extends CreepTask = CreepTask>(
  this: Room,
  taskClass?: TaskClass<Task>,
  excluding?: Creep,
): IterableIterator<Task> {
  yield* TasksOfEntities<Creep, CreepTask, Task>(this.AssignedCreeps, taskClass, excluding);
};

Room.prototype.AssignedTasksWithCreep = function* <Task extends CreepTask = CreepTask>(
  this: Room,
  taskClass?: TaskClass<Task>,
  excluding?: Creep,
): IterableIterator<[Creep, Task]> {
  yield* AssignedTasksWithEntity<Creep, CreepTask, Task>(this.AssignedCreeps, taskClass, excluding);
};

Room.prototype.OnClaimBecomesHostile = function (this: Room, disowned: Room | string): void {
  const hostileInfo = disowned instanceof Room ? '\n' + JSON.stringify(GetHostileInfo(disowned)) : '';
  const roomName = disowned instanceof Room ? disowned.name : disowned;
  notify(`OH NO! Room ${roomName} (claimed by ${this.name}) is now hostile as of ${Game.time}!${hostileInfo}`);
};

Room.prototype.OnClaimBecomesSelfSufficient = function (this: Room, room: Room): void {
  notify(`HOORAY! Room ${room.name} (claimed by ${this.name}) is now self-sufficient as of ${Game.time} :)`);
};

Room.prototype.ClearStructureDependentData = function (this: Room): void {
  this.log.warn('Clearing structure-dependent room data.');
  const state = roomQueryCache(this);

  // Clear cost matricies
  this.memory.pathfindingCostMatrix = undefined;
  this.memory.pathfindingCostMatrixDate = undefined;
  this.colony.ClearStructureCostMatrix(this.name);
  state.structuresCostMatrix = undefined;
  state.creepsCostMatrix = undefined;

  // Also clear the list of mining positions
  this.memory.mines = undefined;
};

function updateStructuresCostMatrix(room: Room): void {
  room.log.info('Updating cost matrix.');
  const matrix = new PathFinder.CostMatrix();
  const terrain = room.getTerrain();
  const sources = room.find(FIND_SOURCES);

  // Set roads to cheapest cost
  for (const s of room.find(FIND_STRUCTURES, { filter: Filters.StructureRoad }))
    matrix.set(s.pos.x, s.pos.y, PATHFINDING_PARAMS.RoadCost);

  // Blot out pathing around sources, since they tend to crowd
  sources.forEach(source => {
    /*
      "Ring Search" Algorithm
      -----------------------

      Given the origin point (`x`, `y`), and radius `r` find the positions at `O`

       - <- x -> +
      -
      ^
      |          r=0
      y    O     H=1
      |          W=1
      v          T=1
      +
          OOO    r=1
          OxO    H=3
          OOO    W=1
                 T=8
         OOOOO
         OxxxO   r=2
         OxxxO   H=5
         OxxxO   W=3
         OOOOO   T=16

        OOOOOOO
        OxxxxxO
        OxxxxxO   r=3
        OxxxxxO   H=7
        OxxxxxO   W=5
        OxxxxxO   T=24
        OOOOOOO

      r=0,H=1,W=1,T=1;pos=[(x, y)]
      r=1,H=3,W=1,T=8;pos=[HPosL=(x-1, y-1),(x-1, y-0),(x-1, y+1),    HPosR=(x+1, y-1),(x+1, y-0), (x+1, y+1)    WTop=(x-0, y-1),    WBot=(x-0, y+1)]
      r=2,H=5,W=3,T=16;pos=[HPosL=(x-2, y-1),(x-2, y-0),(x-2, y+1),(x-2, y-2),(x-2, y+2),   HPosR=...   WTop=(x-1, y-2),(x-0, y-2),(x+1, y-2),  WBot=...]
    */

    // For each 'ring' in the radii
    for (let r = 0; r < PATHFINDING_PARAMS.SourceRadius; r++) {
      // Determine a bias weight for this ring
      const weight = Math.max(
        PATHFINDING_PARAMS.SourceBiasMin,
        PATHFINDING_PARAMS.SourceBiasMax - r * PATHFINDING_PARAMS.SourceBiasFalloff,
      );

      // Set weight of Origin Point
      if (r === 0 && terrain.get(source.pos.x, source.pos.y) !== TERRAIN_MASK_WALL)
        matrix.set(source.pos.x, source.pos.y, weight);
      else {
        // Set weight of ascending left and right columns
        for (const yOff of range(-r, r + 1)) {
          if (terrain.get(source.pos.x - r, source.pos.y + yOff) !== TERRAIN_MASK_WALL)
            matrix.set(source.pos.x - r, source.pos.y + yOff, weight); // Left side
          if (terrain.get(source.pos.x + r, source.pos.y + yOff) !== TERRAIN_MASK_WALL)
            matrix.set(source.pos.x + r, source.pos.y + yOff, weight); // Right side
        }

        // Set weight of ascending top and bottom rows (except the corners)
        const xOffs = r === 1 ? [0] : range(-(r - 1), r);
        for (const xOff of xOffs) {
          if (terrain.get(source.pos.x + xOff, source.pos.y - r) !== TERRAIN_MASK_WALL)
            matrix.set(source.pos.x + xOff, source.pos.y - r, weight); // Top side
          if (terrain.get(source.pos.x + xOff, source.pos.y + r) !== TERRAIN_MASK_WALL)
            matrix.set(source.pos.x + xOff, source.pos.y + r, weight); // Bottom Side
        }
      }
    }
  });

  // Blot out unwalkable structures
  for (const s of room.find(FIND_STRUCTURES, { filter: Filters.NonWalkableStructure }))
    matrix.set(s.pos.x, s.pos.y, PATHFINDING_PARAMS.Unwalkable);

  // Blot out unwalkable construction sites
  for (const s of room.find(FIND_CONSTRUCTION_SITES, { filter: Filters.NonWalkableStructure }))
    matrix.set(s.pos.x, s.pos.y, PATHFINDING_PARAMS.Unwalkable);

  // Blot out exits
  for (const s of room.find(FIND_EXIT)) matrix.set(s.x, s.y, PATHFINDING_PARAMS.ExitCost);

  // Blot out sources
  for (const s of sources) matrix.set(s.pos.x, s.pos.y, PATHFINDING_PARAMS.Unwalkable);

  // Cache
  roomQueryCache(room).structuresCostMatrix = room.colony.SetStructureCostMatrix(room.name, matrix);

  // Memoize
  room.memory.pathfindingCostMatrix = matrix.serialize();
  room.CostMatrixIsStale = false;
}

Room.prototype.AvailableMiningSources = function (this: Room, excluding?: Creep): MiningPosition[] {
  const ret = [];
  const assignedSources = [...this.AssignedTasks(Mine, excluding)].map(p => p.targetId);
  for (const [_room, mines] of this.WorkableClaimedMiningPositions)
    for (const mine of mines) if (!assignedSources.some(amp => amp === mine.source)) ret.push(mine);
  return ret;
};

Room.prototype.UnfilledMiningPositions = function (this: Room): MiningPosition[] {
  const ret = [];
  for (const [_room, mines] of this.WorkableClaimedMiningPositions)
    for (const mine of mines) {
      const pos = DeserializeRoomPosition(mine.pos);
      if (!(pos.roomName in Game.rooms)) {
        // If we can't see the room, it must be free.
        ret.push(mine);
        continue;
      }

      // If we can see the room, rule out positions that are filled
      if (pos.lookFor(LOOK_CREEPS).length === 0) ret.push(mine);
    }
  return ret;
};

Room.prototype.MapWithRoomsInClaimedArea = function <T>(
  this: Room,
  mapper: (r: Room | string) => T,
  includeMainRoom = true,
): [Room | string, T][] {
  const ret: [Room | string, T][] = [];

  if (includeMainRoom) ret.push([this, mapper(this)]);
  for (const name of this.ClaimedNearby) {
    const otherRoom = this.colony.Rooms.get(name);
    if (otherRoom && !otherRoom.controller?.my) ret.push([otherRoom, mapper(otherRoom)]);
    else ret.push([name, mapper(name)]);
  }

  return ret;
};

Room.prototype.FlatMapOverRoomsInClaimedArea = function <E>(
  this: Room,
  mapper: (r: Room | string) => E[],
  includeMainRoom = true,
): E[] {
  return flatten(this.MapWithRoomsInClaimedArea(mapper, includeMainRoom).map(r => r[1]));
};

Room.prototype.CleanupDeadCreeps = function (this: Room): void {
  for (const name in Memory.creeps) {
    // If the creep is dead and was assigned to this room
    if (!(name in Game.creeps) && Memory.creeps[name].room === this.name) {
      this.log.info('Cleaning up memory for a dead creep.', { creepName: name });
      const oldMem = Memory.creeps[name];
      delete Memory.creeps[name];

      // Invoke the role cleanup if they had a role
      if (oldMem.role) {
        const role = this.colony.GetRole(oldMem.role);
        if (role) role.OnCleanup(this, name, oldMem);
      }
    }
  }
};

function eventToName(e: EventConstant): string {
  switch (e) {
    case EVENT_ATTACK:
      return 'EVENT_ATTACK';
    case EVENT_OBJECT_DESTROYED:
      return 'EVENT_OBJECT_DESTROYED';
    case EVENT_ATTACK_CONTROLLER:
      return 'EVENT_ATTACK_CONTROLLER';
    case EVENT_BUILD:
      return 'EVENT_BUILD';
    case EVENT_HARVEST:
      return 'EVENT_HARVEST';
    case EVENT_HEAL:
      return 'EVENT_HEAL';
    case EVENT_REPAIR:
      return 'EVENT_REPAIR';
    case EVENT_RESERVE_CONTROLLER:
      return 'EVENT_RESERVE_CONTROLLER';
    case EVENT_UPGRADE_CONTROLLER:
      return 'EVENT_UPGRADE_CONTROLLER';
    case EVENT_EXIT:
      return 'EVENT_EXIT';
    case EVENT_POWER:
      return 'EVENT_POWER';
    case EVENT_TRANSFER:
      return 'EVENT_TRANSFER';
    default:
      throw new Error(`Invalid EventConstant: ${e}`);
  }
}

Room.prototype.AcumulateEvents = function (this: Room): void {
  const state = roomQueryCache(this);
  if (state.eventsAccumulated) return;
  state.eventsAccumulated = true;

  const existingCount = this.EventCounts;
  const existingAmount = this.EventAmounts;
  const events = this.getEventLog();
  for (const e of events) {
    const name = eventToName(e.event);

    // Increment Count of Event Type
    existingCount[name] = (existingCount[name] ?? 0) + 1;

    // Fetch amount
    let amount;
    if (e.event === EVENT_ATTACK) amount = e.data.damage;
    if (e.event === EVENT_BUILD) amount = e.data.amount;
    if (e.event === EVENT_HARVEST) amount = e.data.amount;
    if (e.event === EVENT_HEAL) amount = e.data.amount;
    if (e.event === EVENT_REPAIR) amount = e.data.amount;
    if (e.event === EVENT_RESERVE_CONTROLLER) amount = e.data.amount;
    if (e.event === EVENT_UPGRADE_CONTROLLER) amount = e.data.amount;
    if (e.event === EVENT_TRANSFER) amount = e.data.amount;

    // Acumuate Amount of Event Type if it had one
    if (amount) existingAmount[name] = (existingAmount[name] ?? 0) + amount;

    // Mark cost matrix as stale for events that change room structures
    if (
      e.event === EVENT_ATTACK_TYPE_NUKE ||
      (e.event === EVENT_OBJECT_DESTROYED && e.data.type !== 'creep') ||
      (e.event === EVENT_BUILD && !e.data.incomplete) ||
      (e.event === EVENT_ATTACK_TYPE_DISMANTLE && !e.data.incomplete)
    )
      this.CostMatrixIsStale = true;
  }
  this.EventCounts = existingCount;
  this.EventAmounts = existingAmount;
};

Room.prototype.RunCreeps = function (this: Room): void {
  for (const role of Object.values(this.colony.Roles)) role.RoomTickStart(this);

  // Run each creep in the room.
  for (const c of this.AssignedCreeps) {
    c.role.TickCreep(c);
    c.DoTasks();
    c.MoveIntoRoomIfOnEdge();
  }

  for (const role of Object.values(this.colony.Roles)) role.RoomTickEnd(this);
};

Room.prototype.RunTowers = function (this: Room): void {
  if (this.DisableTowers) return;

  const towers = this.Towers;
  if (towers.length === 0) return;

  const hostiles = this.Hostiles;
  let weakestFriendly: Creep | undefined;
  let lowestFriendlyHealth = Infinity;
  for (const creep of this.colony.MyCreeps) {
    if (creep.hits >= creep.hitsMax) continue;
    const healthRatio = creep.hits / creep.hitsMax;
    if (healthRatio <= lowestFriendlyHealth) {
      weakestFriendly = creep;
      lowestFriendlyHealth = healthRatio;
    }
  }

  for (const tower of towers) this.TickTower(tower, hostiles, weakestFriendly);
};

Room.prototype.RunLinks = function (this: Room): void {
  // Send energy across links
  for (const sender of this.LinkSenders) for (const receiver of this.LinkReceivers) this.SendLink(sender, receiver);
};

Room.prototype.DrawVisuals = function (this: Room): void {
  // If we were not viewing the room in the browser recently, skip
  if (!this.EnableVisuals) return;
  if (this.EnableRepairOverlay) this.DrawRepairOverlay();
  if (this.EnableCostMatrixOverlay) this.DrawCostMatrixOverlay();
  if (this.EnablePathOverlay) this.DrawPathOverlay();
};

Room.prototype.DrawPathOverlay = function (this: Room): void {
  this.colony.MyCreeps.forEach(c => c.DrawPathInRoom(this));
};

Room.prototype.SendLink = function (this: Room, sender: StructureLink, receiver: StructureLink): void {
  if (!sender.isActive() || !receiver.isActive()) return; // Can't use links
  if (sender.store.getUsedCapacity(RESOURCE_ENERGY) === 0 || sender.cooldown > 0) return; // Can't / Nothing to send
  if (receiver.store.getFreeCapacity(RESOURCE_ENERGY) === 0) return; // No ability to receive
  const ret = sender.transferEnergy(receiver);
  if (ret !== OK)
    this.log.warn('Link energy transfer failed.', {
      sender: sender.id,
      senderUsedCapacity: sender.store.getUsedCapacity(),
      receiver: receiver.id,
      receiverFreeCapacity: receiver.store.getFreeCapacity(),
      result: ret,
    });
};

Room.prototype.ReportHostiles = function (this: Room): void {
  if (Game.time % 10 !== 0) return;
  const hostiles = this.HostileInfo;
  if (hostiles.length >= this.HostileNotificationThreshold) this.log.report('Hostiles spotted.', { hostiles });
};

Room.prototype.GetSpawnableRoles = function (this: Room): SpawnableRoleDetails[] {
  const rolesSpawnable: SpawnableRoleDetails[] = [];
  for (const role of Object.values(this.colony.Roles)) {
    if (role.IsRoleUnderGlobalQuota() && role.IsRoleUnderRoomQuota(this) && role.IsSpawnNeeded(this)) {
      const body = role.GetNewCreepBody(this);
      const available = this.energyAvailable;
      const needed = BodyCost(body);
      if (available < needed) continue;
      const name = `${role.GetNewCreepName(this)}, ${role.roleName}`;
      rolesSpawnable.push({
        role,
        name,
        body,
        available,
        needed,
        globalQuota: role.GetGlobalQuota(),
        globalCount: role.GetGlobalCreepsInRole().length,
        roomQuota: role.GetRoomQuota(this),
        roomCount: role.GetRoomCreepsInRole(this).length,
        timeSinceLastSpawn: Game.time - this.LastSpawnTick(role.roleName),
      });
    }
  }
  return rolesSpawnable;
};

Room.prototype.CheckSpawns = function (this: Room): void {
  const state = roomQueryCache(this);
  if (state.spawnBlocked) return;

  const maxSpawns = this.find(FIND_MY_SPAWNS, { filter: s => !s.spawning }).length;
  if (maxSpawns === 0) {
    this.log.info('All spawns are in use.', { '<rate>': 20 });
    state.spawnBlocked = true;
    return;
  }

  const spawnable = this.GetSpawnableRoles().sort(Sorts.RolePriorityAsc);
  if (spawnable.length === 0) {
    state.spawnBlocked = true;
    return;
  }

  let completedSpawns = 0;
  this.log.info('Attempting Spawns.', {
    spawnable: spawnable.map(s => [s.role.roleName, s.name]),
    completedSpawns,
    maxSpawns,
  });

  for (const {
    role,
    name,
    body,
    available,
    needed,
    roomCount,
    roomQuota,
    timeSinceLastSpawn,
    globalQuota,
    globalCount,
  } of spawnable) {
    const success = this.TrySpawnRole(role, name, body);
    if (!success) {
      this.log.crit('Spawn failed despite having enough energy.', {
        '<role>': role,
        priority: role.priority,
        roomCount,
        roomQuota,
        timeSinceLastSpawn,
        available,
        needed,
        globalQuota,
        globalCount,
      });
      continue;
    }

    this.log.info('Spawn scheduled successfully.', {
      '<role>': role,
      priority: role.priority,
      roomCount,
      roomQuota,
      timeSinceLastSpawn,
      available,
      needed,
      globalQuota,
      globalCount,
    });
    this.SetLastSpawnTick(role.roleName, Game.time);
    role.OnSpawnScheduled(this, name);

    // If we used up all the spawn points, then return early.
    if (++completedSpawns >= maxSpawns) {
      state.spawnBlocked = true;
      return;
    }
  }
};

Room.prototype.TrySpawnRole = function (this: Room, role: CreepRole, name: string, body: BodyPartConstant[]): boolean {
  for (const sp of this.find(FIND_MY_SPAWNS, { filter: s => !s.spawning })) {
    // Get directions to surrounding roads
    const nearbyRoads = sp.pos.findInRange(this.Roads, 1).map(nr => sp.pos.getDirectionTo(nr.pos.x, nr.pos.y));

    // Try to do the spawn
    const result = sp.spawnCreep(body, name, {
      directions: nearbyRoads.length > 0 ? nearbyRoads : undefined,
      memory: {
        room: this.name,
        role: role.roleName,
        stuckTicks: 0,
        lastPos: SerializeRoomPosition(sp.pos),
        spawning: true,
      },
    });
    return result === OK;
  }
  return false;
};

Room.prototype.RoomStateReport = function (this: Room): string {
  let msg = '';
  let totalRoles = 0;
  let spawned = 0;

  // Build a string of role populations
  for (const name of Array.from(Object.keys(this.colony.Roles)).sort()) {
    totalRoles++;
    const role = this.colony.Roles[name];
    if (!role) {
      this.log.crit('Role registry has no instance.', { roleName: name });
      continue;
    }

    const spawnNeeded = role.IsSpawnNeeded(this);
    const roomQuota = role.GetRoomQuota(this);
    const roomCount = role.GetRoomCreepsInRole(this).length;
    const spawnable = roomCount >= roomQuota;
    const spawnableStr = spawnable ? '+' : '';
    const spawnNeededStr = spawnNeeded ? '*' : '';

    if (spawnNeeded || spawnable || roomCount > 0) {
      msg += ` [${name}${spawnNeededStr}${spawnableStr} ${roomCount}/${roomQuota}]`;
      spawned++;
    }
  }

  // Prepend a leader to the populations string.
  msg = `${this.name} (HQ) ::: ${spawned}/${totalRoles} Roles, ${this.AssignedCreeps.length} Assigned Creeps` + msg;

  if (this.storage)
    msg += ` ENERGY IN STORAGE: ${FmtRatios(this.storage.store.getUsedCapacity(RESOURCE_ENERGY), this.storage.store.getCapacity(RESOURCE_ENERGY), true, [], 3, 'K', 1000)}`;

  if (!this.controller) throw new Error(`An owned room should never not have a controller.`);

  const nextLevelStr = this.controller.level === 8 ? '' : ` -> ${this.controller.level + 1}`;
  const downgradeMaintenanceThreshold =
    CONTROLLER_DOWNGRADE[this.controller.level] * UpgradeController.DowngradeMaintenanceRatio;
  const downgradeStr =
    this.controller.ticksToDowngrade < downgradeMaintenanceThreshold
      ? ` , Downgrade in ${this.controller.ticksToDowngrade}`
      : '';
  msg += ` CONTROLLER ${this.controller.level}${nextLevelStr} ${FmtRatios(this.controller.progress, this.controller.progressTotal, true, [], 3, 'K', 1000)}${downgradeStr}`;

  // Append hostile details
  if (this.HostileInfo.length) {
    msg += `\nHOSTILES ${this.HostileInfo.length} :::\n`;
    msg += `\t${FormatHostileInfos(this.HostileInfo)}`;
  }

  // Get info about claimed sources
  msg += `\n\tClaimedSources: ${[...this.WorkableClaimedSources]}`;

  // Get info about claimed rooms
  for (const claim of this.ClaimedNearby)
    msg += `\n\tClaims: ${claim}: Visible ${this.WorkableClaimedRooms.map(r => r.name).includes(claim)}`;

  return msg;
};

Room.prototype.DrawRepairOverlay = function (this: Room): void {
  for (const d of this.ClaimedRepairs)
    this.visual.rect(d.pos.x - 0.5, d.pos.y - 0.5, 1, 1, {
      fill: LerpColour('#ff0000', '#00ff00', d.hits / d.hitsMax),
    });
};

Room.prototype.DrawCostMatrixOverlay = function (this: Room): void {
  for (let x = 0; x < 50; x++)
    for (let y = 0; y < 50; y++) {
      const weight = this.CreepsCostMatrix.get(x, y);
      if (weight > 0)
        this.visual
          .rect(x - 0.5, y - 0.5, 1, 1, { fill: LerpColour('#00ff00', '#ff0000', weight / 255) })
          .text(weight.toString(10), x, y);
    }
};

Room.prototype.TickTower = function (
  this: Room,
  tower: StructureTower,
  hostiles: Creep[],
  weakestFriendly?: Creep,
): void {
  const supplyRatio = tower.store.getUsedCapacity(RESOURCE_ENERGY) / tower.store.getCapacity(RESOURCE_ENERGY);
  if (!tower.isActive || !supplyRatio) return; // RCL or Energy too low to work

  // Critical Tasks - Always performed regardless of ener

  // Attacks
  if (hostiles.length && this.AttackHostiles && !this.DisableTowerAttacks) {
    this.visual.circle(tower.pos, {
      radius: this.TowerAttackRange,
      stroke: Colours.ATTACK_RANGE,
      opacity: 0.1,
      strokeWidth: 0.5,
    });

    // Find lowest health hostile in range
    let weakestHostile: Creep | undefined;
    let lowestHostileHealth = Infinity;
    for (const hostile of hostiles) {
      if (tower.pos.getRangeTo(hostile.pos) > this.TowerAttackRange) continue;
      const healthRatio = hostile.hits / hostile.hitsMax;
      if (healthRatio <= lowestHostileHealth) {
        weakestHostile = hostile;
        lowestHostileHealth = healthRatio;
      }
    }
    if (weakestHostile) {
      const res = tower.attack(weakestHostile);
      this.log.debug('Tower attacked a hostile creep.', {
        targetName: weakestHostile.name,
        owner: weakestHostile.owner.username,
        hits: weakestHostile.hits,
        hitsMax: weakestHostile.hitsMax,
        result: res,
      });
      return;
    }
  }

  // My creeps in need of healing, weakest first
  if (weakestFriendly) {
    const res = tower.heal(weakestFriendly);
    this.log.debug('Tower healed a friendly creep.', {
      targetName: weakestFriendly.name,
      hits: weakestFriendly.hits,
      hitsMax: weakestFriendly.hitsMax,
      result: res,
    });
    return;
  }

  // If we have enough energy, repair the most damaged structure in the room
  if (supplyRatio >= this.TowerCriticalSupplyRatio) {
    const repairGroup = FindHighestPriorityRepairGroup(this, this.PendingRepairs);
    if (repairGroup) {
      const target = repairGroup.repairs.sort(Sorts.StructureHitsRatioAsc)[0];
      if (target) tower.repair(target);
    }
  }
};

Room.prototype.BuildRoads = function (this: Room): void {
  // Check if we need to build a road.
  const start = Game.flags.RoadStart;
  const end = Game.flags.RoadEnd;
  if (start && end) {
    // Find a path in the same room
    const path = start.pos.findPathTo(end, { maxRooms: 1, swampCost: 2, plainCost: 4, ignoreCreeps: true });
    let built = false;

    if (this.createConstructionSite(start.pos.x, start.pos.y, STRUCTURE_ROAD) === OK) built = true;
    for (const pos of path) if (this.createConstructionSite(pos.x, pos.y, STRUCTURE_ROAD) === OK) built = true;
    if (this.createConstructionSite(end.pos.x, end.pos.y, STRUCTURE_ROAD) === OK) built = true;

    if (built) {
      start.remove();
      end.remove();
    }
  }
};

Room.prototype.PathCost = function (
  this: Room,
  ownedRoomCost: number,
  claimedRoomCost: number,
  highwayRoomCost: number,
  neutralRoomCost: number,
  allyRoomCost: number,
  rivalRoomCost: number,
  invaderCost: number,
  neverVisitedCost = Infinity,
): number {
  if (IsAHighway(this.name)) return highwayRoomCost;
  if (this.colony.AllClaimedNearby.includes(this.name)) return claimedRoomCost;
  if (!this.controller || !this.controller.owner) return neutralRoomCost;
  if (this.controller.owner.username === this.colony.username) return ownedRoomCost;
  if (this.colony.IsAlly(this.controller.owner.username)) return allyRoomCost;
  if (this.colony.IsRival(this.controller.owner.username)) return rivalRoomCost;
  if (this.controller.owner.username === INVADER_USERNAME) return invaderCost;
  this.log.warn('We have visibility on a never visited room');
  return neverVisitedCost;
};

export {};
