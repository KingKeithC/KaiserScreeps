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

// Excludes Claim task state, which changes within a tick; worker exclusion is applied on read.
export interface ClaimCandidateCache {
  nearby: string[];
  flagged: string[];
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

  override GetMinQuota(room: Room): number {
    return this.UnworkedClaims(room).length;
  }

  get ClaimFlags(): Flag[] {
    return Object.values(Game.flags).filter(f => f.name.startsWith('Claim'));
  }

  UnworkedClaims(room: Room, excluding?: Creep): ClaimedRoomInfo[] {
    const { nearby, flagged } = this.ClaimCandidates(room);
    const roomsBeingClaimed = this.RoomsBeingClaimed(excluding);

    const unworked: ClaimedRoomInfo[] = [];
    for (const roomName of nearby) {
      if (roomsBeingClaimed.has(roomName)) continue;
      if (this.ShouldDelaySpawnForSafeMode(room, roomName)) continue;
      unworked.push({ roomName, tryToClaim: false });
    }
    for (const roomName of flagged)
      unworked.push({ roomName, tryToClaim: Game.rooms[roomName]?.TickCache.tryToClaim ?? false });
    return unworked;
  }

  private ClaimCandidates(room: Room): ClaimCandidateCache {
    const cache = room.TickCache;
    if (cache.claimCandidates) return cache.claimCandidates;

    const otherRoomsClaims = room.ClaimedByOtherRoomsInThisColony;
    const nearby = unique(this.colony.AllClaimedNearby).filter(roomName => {
      if (otherRoomsClaims.includes(roomName)) return false;
      const claimedRoom = Game.rooms[roomName];
      return !(claimedRoom && this.colony.MyRooms.has(claimedRoom));
    });
    const flagged = this.ClaimFlags.map(f => f.pos.roomName).filter(roomName => !otherRoomsClaims.includes(roomName));
    return (cache.claimCandidates = { nearby, flagged });
  }

  private RoomsBeingClaimed(excluding?: Creep): Set<string> {
    return new Set([...this.colony.AssignedTasks(Claim, excluding)].map(p => p.targetRoomPosition.roomName));
  }

  // Returns true when the claim is in another player's safe mode, delaying spawns for the room.
  private ShouldDelaySpawnForSafeMode(room: Room, roomName: string): boolean {
    const controller = Game.rooms[roomName]?.controller;
    const username = this.colony.username;
    if (
      GetValueByName(this.dontSpawnBefore, room, () => Game.time) > Game.time ||
      username === undefined ||
      controller?.owner === undefined ||
      controller.owner.username === username ||
      controller.safeMode === undefined
    )
      return false;

    this.log.warn('Claimed room in safe mode, delaying spawn.');
    this.dontSpawnBefore[room.name] = Game.time + controller.safeMode;
    return true;
  }

  override SelectNextTask(creep: Creep): CreepTask | null {
    for (const c of this.UnworkedClaims(creep.AssignedRoom, creep))
      if (c.roomName in Game.rooms) {
        const controller = Game.rooms[c.roomName].controller;
        if (controller !== undefined) return new Claim(controller, c.tryToClaim);
      } else return new Move(new RoomPosition(25, 25, c.roomName), 20);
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
