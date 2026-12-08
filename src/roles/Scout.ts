import { Move } from 'tasks';
import type { CreepTask } from 'types/tasks';
import { Filters, MakeBody } from 'utils/Collections';
import { RefreshRoomSnapshot } from 'utils/RoomUtils';
import { CreepRoleBase } from './Role';
import type { CreepRole } from 'types/roles';

declare global {
  interface CreepMemory {
    lastMoveAssignedTick?: number;
  }
}

export class Scout extends CreepRoleBase implements CreepRole {
  readonly groupName = 'Scouts';
  readonly roleName = 'Scout';
  readonly priority = 20;

  static override readonly NeverSeenRoomPathCost = 1;

  RandomMoveRadius = 3;
  MaxSearchAttempts = 10;
  ScoutStuckRetargetTicks = 100;
  MoveTaskCooldownTicks = 20;

  GetNewCreepBody(): BodyPartConstant[] {
    return MakeBody([MOVE, 1]);
  }

  GetMinQuota(): number {
    return 1;
  }

  IsSpawnNeeded(room: Room): boolean {
    return room.controller ? room.controller.level >= 3 : false;
  }

  OnSpawn(creep: Creep): void {
    creep.notifyWhenAttacked(false);
  }

  TickCreep(creep: Creep): void {
    if (Filters.Damaged(creep))
      this.log.warn("I'm being attacked.", {
        '<creep>': creep,
        hits: creep.hits,
        hitsMax: creep.hitsMax,
        healthPercent: Number(((creep.hits / creep.hitsMax) * 100).toPrecision(4)),
      });

    RefreshRoomSnapshot(this.colony.ScoutInterval, creep.room, creep.memory.room);
    this.RefreshClaimTask(creep.room);
  }

  // Reading the getter generates the room's claim task; EndOfTick saves it to memory.
  RefreshClaimTask(room: Room): void {
    void room.ClaimTask;
  }

  SelectNextTask(creep: Creep): CreepTask | null {
    const lastAssigned = creep.memory.lastMoveAssignedTick;
    if (lastAssigned !== undefined && Game.time - lastAssigned < this.MoveTaskCooldownTicks) return null;

    const flaggedRoom = this.FindUnclaimedFlaggedRoom(creep);
    if (flaggedRoom) return this.AssignMove(creep, new Move(new RoomPosition(25, 25, flaggedRoom), 20));

    const newRoom = this.FindNearbyRandomRoom(creep);
    if (newRoom) return this.AssignMove(creep, new Move(new RoomPosition(25, 25, newRoom), 40));
    return null;
  }

  private AssignMove(creep: Creep, task: Move): Move {
    creep.memory.lastMoveAssignedTick = Game.time;
    return task;
  }

  // Nearest invisible claim-flagged room with no saved claim task and not recently scouted.
  FindUnclaimedFlaggedRoom(creep: Creep): string | null {
    let nearest: string | null = null;
    let nearestDist = Infinity;
    for (const flag of this.colony.GetClaimFlags()) {
      const roomName = flag.pos.roomName;
      if (roomName in Game.rooms) continue;

      const roomMemory = Memory.rooms[roomName];
      if (roomMemory?.claimTask) continue;
      const lastSeen = roomMemory?.lastVisited;
      if (lastSeen && Game.time - lastSeen < this.colony.ScoutInterval) continue;

      const dist = Game.map.getRoomLinearDistance(creep.room.name, roomName);
      if (dist < nearestDist) {
        nearest = roomName;
        nearestDist = dist;
      }
    }
    return nearest;
  }

  FindNearbyRandomRoom(creep: Creep): string | null {
    for (let attempts = 0; attempts < this.MaxSearchAttempts; attempts++) {
      const roomIsNorth = creep.room.name.includes('N');
      const [hRange, roomMapYStr] = creep.room.name.split(roomIsNorth ? 'N' : 'S');
      const roomMapY = Number.parseInt(roomMapYStr, 10);
      const roomIsEast = hRange.includes('E');
      const [_, roomMapXStr] = hRange.split(roomIsEast ? 'E' : 'W');
      const roomMapX = Number.parseInt(roomMapXStr, 10);
      const xBias = 2 * this.RandomMoveRadius * Math.random() - this.RandomMoveRadius;
      const yBias = 2 * this.RandomMoveRadius * Math.random() - this.RandomMoveRadius;
      const newRoomMapX = Math.abs(Math.floor(roomMapX + xBias));
      const newRoomMapY = Math.abs(Math.floor(roomMapY + yBias));
      const targetRoomName = `${roomIsEast ? 'E' : 'W'}${newRoomMapX}${roomIsNorth ? 'N' : 'S'}${newRoomMapY}`;

      // Check distance
      const dist = Game.map.getRoomLinearDistance(creep.room.name, targetRoomName);
      if (dist > this.RandomMoveRadius) continue;

      // Check recency
      const roomMemory = Memory.rooms[targetRoomName];
      const lastSeen = roomMemory?.lastVisited;
      if (lastSeen && Game.time - lastSeen < this.colony.ScoutInterval) {
        this.log.info('Random target was visited too recently.', {
          '<creep>': creep,
          targetRoomName,
          ticksSinceLastSeen: Game.time - lastSeen,
          reportTTL: this.colony.ScoutInterval,
        });
        continue;
      }

      // Skip rooms owned by allies / rivals
      if (roomMemory && roomMemory.owner) {
        if (this.colony.Allies.includes(roomMemory.owner)) {
          this.log.info('Random target is owned by an ally.', {
            '<creep>': creep,
            targetRoomName,
            owner: roomMemory.owner,
          });
          continue;
        }

        if (this.colony.Rivals.includes(roomMemory.owner)) {
          this.log.info('Random target is owned by a rival.', {
            '<creep>': creep,
            targetRoomName,
            owner: roomMemory.owner,
          });
          continue;
        }
      }

      this.log.info('Journeying to a scouting target.', { '<creep>': creep, targetRoomName, distance: dist });
      return targetRoomName;
    }
    this.log.info('No suitable scouting destination found.', {
      '<creep>': creep,
      searchAttempts: this.MaxSearchAttempts,
    });
    return null;
  }
}
