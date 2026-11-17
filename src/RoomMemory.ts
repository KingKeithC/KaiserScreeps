import type { Dictionary } from 'lodash';
import { GetHostileInfo, GetMiningPositions, MiningPosition } from 'utils/RoomUtils';
import { Logger } from 'utils/Logger';

declare global {
  interface Room {
    Mines: MiningPosition[];
    LastSeen: RoomMemory['lastSeen'];
    HasController: RoomMemory['hasController'];
    NumberOfSources: RoomMemory['numberOfSources'];
    Status: RoomMemory['status'];
    DescribeExits: RoomMemory['describeExits'];
    Owner: RoomMemory['owner'];
    Reservation: RoomMemory['reservation'];
    Mineral: RoomMemory['mineral'];
    Deposit: RoomMemory['deposit'];
    ScoutedHostiles: RoomMemory['hostiles'];
    ScoutedFromOutpost: RoomMemory['scoutedFromOutpost'];
    DistFromOutpost: RoomMemory['distFromOutpost'];
    MinHostilesForResponse: number;
    StoreOverUpgrade: boolean;
    EnableRepairOverlay: boolean;
    AttackHostiles: boolean;
    DisableWarriors: boolean;
    DisableTowers: boolean;
    DisableTowerAttacks: boolean;
    TowerAttackRange: number;
    TowerCriticalSupplyRatio: number;
    HostileNotificationThreshold: number;
    StorageWartimeEnergyBuffer: number;
    LinkGroups: { [key: string]: Id<StructureLink>[] };
    EnableCostMatrixOverlay: boolean;
    ForeverRepairs: boolean;
    EventCounts: Dictionary<number>;
    EventAmounts: Dictionary<number>;
  }
}

Object.defineProperties(Room.prototype, {
  LastSeen: {
    configurable: true,
    get(this: Room): RoomMemory['lastSeen'] {
      return this.memory.lastSeen;
    },
    set(this: Room, value: RoomMemory['lastSeen']) {
      this.memory.lastSeen = value;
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
    get(this: Room): Dictionary<number> {
      return (this.memory.eventCounts ??= {});
    },
    set(this: Room, value: Dictionary<number>) {
      this.memory.eventCounts = value;
    },
  },
  EventAmounts: {
    configurable: true,
    get(this: Room): Dictionary<number> {
      return (this.memory.eventAmounts ??= {});
    },
    set(this: Room, value: Dictionary<number>) {
      this.memory.eventAmounts = value;
    },
  },
});

export {};
