import type { Colony } from 'Colony';
import type { Claim } from 'tasks/Claim';
import { Logger } from 'utils/Logger';
import { RefreshRoomSnapshot } from 'utils/RoomUtils';

declare const global: { Colony: Colony };

declare global {
  interface RoomMemory {
    claimTask?: Claim | null;
  }

  interface Room {
    readonly colony: Colony;
    readonly log: Logger<Room>;
    readonly My: boolean;
    StartOfTick(): void;
    EndOfTick(): void;
    Main(): void;
    RunCreeps(): void;
  }
}

Object.defineProperties(Room.prototype, {
  My: {
    configurable: true,
    get(this: Room): boolean {
      return this.controller?.my ?? false;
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
      return (this.TickCache.log ??= new Logger(this, { formatArgs: { '<room>': this } }));
    },
  },
});

Room.prototype.StartOfTick = function (this: Room): void {
  if (this.My || !this.controller) return;
  this.TickCache.tryToReserve = this.ClaimFlags.length > 0;
  this.TickCache.tryToClaim = this.ClaimFlags.some(f => f.name.endsWith('!!!'));
};

Room.prototype.EndOfTick = function (this: Room): void {
  // Delete stale cost matrices
  if (this.CostMatrixIsStale) this.ClearStructureDependentData();

  // Persist the claim so claimers can reach this room while it is not visible.
  this.memory.claimTask = this.ClaimTask ?? undefined;
};

Room.prototype.Main = function (this: Room): void {
  this.AcumulateEvents();
  this.BuildRoads();
  if (this.colony.MyRooms.has(this)) {
    this.CleanupDeadCreeps(); // Should be done before RunCreeps
    this.ReportHostiles();
    this.RunLinks();
    this.RunTowers();
    this.RunCreeps();
    this.CheckSpawns();
    this.colony.Trading.OncePerRoom(this);
  } else RefreshRoomSnapshot(this.colony.ScoutInterval, this);

  this.DrawVisuals();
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
