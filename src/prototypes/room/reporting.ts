import { UpgradeController } from 'tasks';
import { FmtRatios, LerpColour } from 'utils/Collections';
import { FormatHostileInfos } from 'utils/RoomUtils';

declare global {
  interface RoomMemory {
    enableVisuals?: boolean;
    lastViewed?: Game['time'];
  }

  interface Room {
    readonly EnableVisuals: boolean;
    AcumulateEvents(): void;
    ReportHostiles(): void;
    RoomStateReport(): string;
    DrawVisuals(): void;
    DrawRepairOverlay(): void;
    DrawCostMatrixOverlay(): void;
    DrawPathOverlay(): void;
  }
}

Object.defineProperties(Room.prototype, {
  EnableVisuals: {
    configurable: true,
    get(this: Room): boolean {
      if (this.memory.enableVisuals === false) return false;
      return Game.time - (this.memory.lastViewed ?? 0) <= 10;
    },
  },
});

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
  const state = this.TickCache;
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

Room.prototype.ReportHostiles = function (this: Room): void {
  if (Game.time % 10 !== 0) return;
  const hostiles = this.HostileInfo;
  if (hostiles.length >= this.HostileNotificationThreshold) this.log.report('Hostiles spotted.', { hostiles });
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

Room.prototype.DrawRepairOverlay = function (this: Room): void {
  for (const d of this.DamagedStructures)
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
