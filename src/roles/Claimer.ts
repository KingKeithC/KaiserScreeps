import { unique } from 'lodash';
import { Claim, Move } from 'tasks';
import { CreepTask } from 'tasks/types';
import { GetValueByName, MakeBody } from 'utils/Collections';
import { FirstBodyByEnergyCapacity } from 'utils/RoomUtils';
import { CreepRoleBase, CreepRole } from './Role';

interface ClaimedRoomInfo {
  roomName: string;
  tryToClaim: boolean;
}

export class Claimer extends CreepRoleBase implements CreepRole {
  readonly groupName = 'Warriors';
  readonly roleName = 'Claimer';
  readonly priority = 2;

  PossibleBodies = [
    MakeBody([MOVE, 2], [CLAIM, 2]), // 1300
    MakeBody([MOVE, 1], [CLAIM, 1]), // 650
  ];

  GetNewCreepBody(room: Room): BodyPartConstant[] {
    return (
      FirstBodyByEnergyCapacity(room, ...this.PossibleBodies) ?? this.PossibleBodies[this.PossibleBodies.length - 1]
    );
  }

  private dontSpawnBefore: { [roomName: Room['name']]: number } = {};

  IsSpawnNeeded(room: Room): boolean {
    const dontSpawnHereBefore = GetValueByName(this.dontSpawnBefore, room, () => Game.time);
    if (dontSpawnHereBefore > Game.time) return false;
    return this.UnworkedClaims(room).length > 0;
  }

  override GetMinQuota(): number {
    return 1;
  }

  get ClaimFlags(): Flag[] {
    return Object.values(Game.flags).filter(f => f.name.startsWith('Claim'));
  }

  UnworkedClaims(room: Room, excluding?: Creep): ClaimedRoomInfo[] {
    const claimsBeingWorked = unique(
      [...this.colony.AssignedTasks(Claim, excluding)].map(p => p.targetRoomPosition.roomName),
    );
    const claimsByThisRoomBeingWorked = claimsBeingWorked.filter(c => room.ClaimedNearby.includes(c));
    const unworked = [];
    for (const nearbyClaim of unique(this.colony.AllClaimedNearby)) {
      if (room.ClaimedByOtherRoomsInThisColony.includes(nearbyClaim)) continue;

      const claimedRoom = Game.rooms[nearbyClaim];
      if (claimsByThisRoomBeingWorked.includes(nearbyClaim)) continue;
      else if (
        GetValueByName(this.dontSpawnBefore, room, () => Game.time) <= Game.time &&
        this.colony.username !== undefined &&
        claimedRoom &&
        claimedRoom.controller?.owner !== undefined &&
        claimedRoom.controller.owner.username !== this.colony.username &&
        claimedRoom.controller.safeMode !== undefined
      ) {
        this.log.warn('Claimed room in safe mode, delaying spawn.');
        this.dontSpawnBefore[room.name] = Game.time + claimedRoom.controller.safeMode;
        continue;
      } else unworked.push({ roomName: nearbyClaim, tryToClaim: false });
    }

    for (const flag of this.ClaimFlags) {
      if (room.ClaimedByOtherRoomsInThisColony.includes(flag.pos.roomName)) continue;
      if (claimsByThisRoomBeingWorked.includes(flag.pos.roomName)) continue;
      unworked.push({ roomName: flag.pos.roomName, tryToClaim: flag.name.endsWith('!!!') });
    }

    return unworked;
  }

  override SelectNextTask(creep: Creep): CreepTask | null {
    for (const c of this.UnworkedClaims(creep.AssignedRoom, creep))
      if (c.roomName in Game.rooms) {
        const controller = Game.rooms[c.roomName].controller;
        if (controller !== undefined) return new Claim(controller, c.tryToClaim);
      } else {
        const exit = creep.room.findExitTo(c.roomName);
        if (exit === ERR_NO_PATH || exit === ERR_INVALID_ARGS) return null;
        const expitPos = creep.pos.findClosestByPath(exit);
        if (!expitPos) return null;

        // Set the entry pos to be 2 linear tiles toward the exit dir
        const entryPos = new RoomPosition(expitPos.x, expitPos.y, c.roomName);
        if (expitPos.y === 0)
          // MOVE UP
          entryPos.y = 48;
        else if (expitPos.x === 49)
          // MOVE RIGHT
          entryPos.x = 1;
        else if (expitPos.y === 49)
          // MOVE DOWN
          entryPos.y = 1;
        else if (expitPos.x === 0)
          // LEFT
          entryPos.x = 48;

        return new Move(entryPos, 0);
      }
    return null;
  }

  TickCreep(creep: Creep): void {
    // If we are in a room claimed by a claim flag, and no others, than
    if (
      creep.pos.roomName !== creep.AssignedRoom.name &&
      this.ClaimFlags.map(f => f.pos.roomName).includes(creep.pos.roomName) &&
      !creep.AssignedRoom.ClaimedNearby.includes(creep.pos.roomName) &&
      !creep.AssignedRoom.ClaimedByOtherRoomsInThisColony.includes(creep.pos.roomName)
    )
      creep.colony.StakeClaimOnRoom(creep);
  }
}
