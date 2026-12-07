declare global {
  interface Creep {
    readonly IsCarrying: boolean;
    readonly HasEnergy: boolean;
    readonly HasNonEnergy: boolean;
    readonly IsEmpty: boolean;
    readonly IsFull: boolean;
    readonly EnergyRatio: number;
    // `store` is the start-of-tick snapshot; these apply the transfers already registered this tick.
    UsedCapacity(resourceType?: ResourceConstant): number;
    FreeCapacity(resourceType?: ResourceConstant): number;
  }
}

Object.defineProperties(Creep.prototype, {
  IsCarrying: {
    configurable: true,
    get(this: Creep): boolean {
      return this.UsedCapacity() > 0;
    },
  },
  HasEnergy: {
    configurable: true,
    get(this: Creep): boolean {
      return this.UsedCapacity(RESOURCE_ENERGY) > 0;
    },
  },
  HasNonEnergy: {
    configurable: true,
    get(this: Creep): boolean {
      return this.UsedCapacity() > this.UsedCapacity(RESOURCE_ENERGY);
    },
  },
  IsEmpty: {
    configurable: true,
    get(this: Creep): boolean {
      return this.UsedCapacity() === 0;
    },
  },
  IsFull: {
    configurable: true,
    get(this: Creep): boolean {
      return this.FreeCapacity() === 0;
    },
  },
  EnergyRatio: {
    configurable: true,
    get(this: Creep): number {
      return this.UsedCapacity(RESOURCE_ENERGY) / this.store.getCapacity(RESOURCE_ENERGY);
    },
  },
});

Creep.prototype.UsedCapacity = function (this: Creep, resourceType?: ResourceConstant): number {
  const ledger = this.colony.Logistics.ledger;
  const room = this.pos.roomName;
  const used = this.store.getUsedCapacity(resourceType) ?? 0;
  return Math.max(0, used + ledger.Inflow(room, this.id, resourceType) - ledger.Outflow(room, this.id, resourceType));
};

Creep.prototype.FreeCapacity = function (this: Creep, resourceType?: ResourceConstant): number {
  const ledger = this.colony.Logistics.ledger;
  const room = this.pos.roomName;
  const free = this.store.getFreeCapacity(resourceType) ?? 0;
  return Math.max(0, free - ledger.Inflow(room, this.id) + ledger.Outflow(room, this.id));
};

export {};
