import { CreepExtra } from 'Creep';
import { RoomExtra } from 'Room';
import { Move } from 'tasks';
import { CreepTask } from 'tasks/types';
import { Filters, MakeBody } from 'utils/Collections';
import { RoomReport } from 'utils/RoomUtils';
import { CreepRoleBase, CreepRole } from './Role';

export interface ScoutingReport extends RoomReport {
  scoutedFromOutpost?: string;
  distFromOutpost?: number;
}

export class Scout extends CreepRoleBase implements CreepRole {
  readonly groupName = 'Scouts';
  readonly roleName = 'Scout';
  readonly priority = 20;

  RandomMoveRadius = 3;
  MaxSearchAttempts = 10;
  ScoutStuckRetargetTicks = 100;

  GetNewCreepBody(): BodyPartConstant[] {
    return MakeBody([MOVE, 1]);
  }

  static ScoutReportTTL = 2000;

  // 1 per owned room
  GetMinQuota(): number {
    return 1;
  }

  // Ensure a scout is only spawned once every `ScoutReportTTL` ticks.
  // And when no other scout assigned to this room is living.
  IsSpawnNeeded(room: RoomExtra): boolean {
    return Game.time - room.LastSpawnTick(this.roleName) > Scout.ScoutReportTTL;
  }

  OnSpawn(creep: CreepExtra): void {
    creep.notifyWhenAttacked(false);
  }

  TickCreep(creep: CreepExtra): void {
    if (Filters.Damaged(creep))
      this.log.warn("I'm being attacked.", {
        '<creep>': creep,
        hits: creep.hits,
        hitsMax: creep.hitsMax,
        healthPercent: Number(((creep.hits / creep.hitsMax) * 100).toPrecision(4)),
      });
    creep.UpdateScoutingReportForStoodInRoom();
  }

  SelectNextTask(creep: CreepExtra): CreepTask | null {
    const newRoom = this.FindNearbyRandomRoom(creep);
    if (newRoom) return new Move(new RoomPosition(25, 25, newRoom), 40);
    return null;
  }

  FindNearbyRandomRoom(creep: CreepExtra): string | null {
    Memory.scoutingReports ??= {};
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
      const existingReport = Memory.scoutingReports[targetRoomName];
      const lastVisitedTooRecently =
        existingReport && existingReport.lastSeen && Game.time - existingReport.lastSeen < Scout.ScoutReportTTL;
      if (lastVisitedTooRecently) {
        this.log.info('Random target was visited too recently.', {
          '<creep>': creep,
          targetRoomName,
          ticksSinceLastSeen: Game.time - existingReport.lastSeen,
          reportTTL: Scout.ScoutReportTTL,
        });
        continue;
      }

      // Skip rooms owned by allies / rivals
      if (existingReport && existingReport.owner) {
        if (this.colony.Allies.includes(existingReport.owner)) {
          this.log.info('Random target is owned by an ally.', {
            '<creep>': creep,
            targetRoomName,
            owner: existingReport.owner,
          });
          continue;
        }

        if (this.colony.Rivals.includes(existingReport.owner)) {
          this.log.info('Random target is owned by a rival.', {
            '<creep>': creep,
            targetRoomName,
            owner: existingReport.owner,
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
