import type { Colony } from 'Colony';
import type { CreepRole } from 'types/roles';
import { Logger } from 'utils/Logger';

declare const global: { Colony: Colony };

declare global {
  interface CreepMemory {
    role?: CreepRole['roleName'];
    room?: Room['name'];
  }

  interface Creep {
    readonly colony: Colony;
    readonly log: Logger<Creep>;
    readonly role: CreepRole;
    readonly AssignedRoom: Room;
  }
}

Object.defineProperties(Creep.prototype, {
  colony: {
    configurable: true,
    get(): Colony {
      return global.Colony;
    },
  },
  log: {
    configurable: true,
    get(this: Creep): Logger<Creep> {
      return (this.TickCache.log ??= new Logger(this, { formatArgs: { '<creep>': this } }));
    },
  },
  role: {
    configurable: true,
    get(this: Creep): CreepRole {
      // It's a game breaking error to have no role
      if (!this.memory.role) throw new Error(`Creep ${this.name} has no role: ${this.memory.role}`);
      return this.colony.GetRole(this.memory.role);
    },
  },
  AssignedRoom: {
    configurable: true,
    get(this: Creep): Room {
      const state = this.TickCache;
      if (state.assignedRoom) return state.assignedRoom;

      if (!this.memory.room) {
        this.log.crit('Creep has no assigned room.');
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        return null!;
      }
      let room: Room | undefined;
      for (const candidate of this.colony.MyRooms) {
        if (candidate.name === this.memory.room) {
          room = candidate;
          break;
        }
      }
      if (!room) {
        this.log.crit('Assigned room is not in the colony.', { assignedRoom: this.memory.room });
        // eslint-disable-next-line @typescript-eslint/no-non-null-assertion
        return null!;
      }
      return (state.assignedRoom = room);
    },
  },
});
