import { Colours } from 'Data';
import { Sorts } from 'utils/Collections';

declare global {
  interface Room {
    BuildRoads(): void;
    CleanupDeadCreeps(): void;
    RunLinks(): void;
    SendLink(sender: StructureLink, receiver: StructureLink): void;
    RunTowers(): void;
    TickTower(tower: StructureTower, hostiles: Creep[], weakestFriendly?: Creep): void;
  }
}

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

Room.prototype.RunLinks = function (this: Room): void {
  // Send energy across links
  for (const sender of this.LinkSenders) for (const receiver of this.LinkReceivers) this.SendLink(sender, receiver);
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

  // Damaged structures repair
  if (supplyRatio >= this.TowerCriticalSupplyRatio) {
    const repairGroup = this.RepairPriority;
    if (repairGroup) {
      const target = repairGroup.sort(Sorts.StructureHitsRatioAsc)[0];
      if (target) tower.repair(target);
    }
  }
};
