import { CreepExtra } from 'Creep';
import { INVADER_USERNAME, SOURCE_KEEPER_USERNAME } from 'Data';
import { sum } from 'lodash';
import { Move, Attack } from 'tasks';
import { CreepTask } from 'tasks/types';
import { MakeBody, SerializeRoomPosition } from 'utils/Collections';
import { FromEdgeIntoRoom } from 'utils/CreepUtils';
import { AddDirectionToPosition, FindClosestOfRoom, IsWalkable } from 'utils/RoomUtils';
import { CreepRole, CreepRoleBase } from './Role';

type AttackPhase = 'Queue' | 'Drain' | 'Attack';

export class SourceTaker extends CreepRoleBase implements CreepRole {
  override roleName = 'SourceTaker';
  override groupName = 'Warriors';
  override priority = 30;

  Quota = 4;
  RallyRange = 3;

  override GetGlobalQuota = () => this.Quota;
  GetMinQuota(): number {
    return this.SourceKeeperFlag !== undefined ? this.Quota : 0;
  }

  IsSpawnNeeded(): boolean {
    return this.SourceKeeperFlag !== undefined;
  }

  NextAttackPhase(): AttackPhase {
    const creeps = this.GetGlobalCreepsInRole();
    if (!this.SourceKeeperFlag) return 'Queue';
    if (this.attackPhase === 'Queue') {
      if (creeps.length === 0 || creeps.length < this.GetGlobalQuota()) return 'Queue';
      if (
        !creeps.every(creep => {
          const slot = this.queueAssignments.get(creep.name);
          return slot !== undefined && creep.pos.isEqualTo(slot) && creep.fatigue === 0;
        })
      )
        return 'Queue';
      return 'Drain';
    }

    const keeperRoom = this.colony.Rooms.get(this.SourceKeeperFlag.pos.roomName);
    if (!keeperRoom) return creeps.length === 0 ? 'Queue' : 'Drain';

    // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
    const invaderTowers = keeperRoom.find(FIND_STRUCTURES, {
      filter: s => s.structureType === STRUCTURE_TOWER && s.owner && s.owner.username === INVADER_USERNAME,
    }) as StructureTower[];

    if (sum(invaderTowers, t => t.store.getUsedCapacity(RESOURCE_ENERGY) ?? 0) > 0) {
      return 'Drain';
    }

    return 'Attack';
  }

  private attackPhase: AttackPhase = 'Queue';
  get AttackPhase(): AttackPhase {
    return this.attackPhase;
  }

  // When the attack phase changes, complete the current task of all creeps in this role
  set AttackPhase(phase: AttackPhase) {
    if (this.attackPhase !== phase) {
      if (phase === 'Queue') this.GenerateQueueSlots();
      this.GetGlobalCreepsInRole().forEach(creep => {
        if (creep.currentTask) creep.currentTask.isCompleteFlag = true;
      });
    }
    this.attackPhase = phase;
  }

  GetNewCreepBody(): BodyPartConstant[] {
    return MakeBody([MOVE, 6], [HEAL, 6]);
  }

  override OnSpawn(creep: CreepExtra): void {
    creep.notifyWhenAttacked(false);
    creep.EnableSwitchMoveMode = false;
  }

  get SourceKeeperFlag(): Flag | undefined {
    return Game.flags.SourceKeeper;
  }

  private queueSlots: RoomPosition[] = [];
  private queueAssignments = new Map<string, RoomPosition>();
  private sourceKeeperFlagPosition?: string;

  GenerateQueueSlots(): void {
    this.queueSlots = [];
    this.queueAssignments.clear();
    const myRooms = this.colony.MyRooms.map(r => r.name);
    if (!this.SourceKeeperFlag) return;
    const closestRoomName = FindClosestOfRoom(myRooms, this.SourceKeeperFlag.pos.roomName);
    if (!closestRoomName) return;
    const closestRoom = this.colony.Rooms.get(closestRoomName);
    const room = Game.rooms[closestRoomName];
    if (!closestRoom || !room) return;
    const exitToTargetRoom = closestRoom.findExitTo(this.SourceKeeperFlag.pos.roomName);
    if (!exitToTargetRoom || exitToTargetRoom === ERR_NO_PATH || exitToTargetRoom === ERR_INVALID_ARGS) return;
    const directionToSafety = FromEdgeIntoRoom(exitToTargetRoom);
    const exitPoss = closestRoom.find(exitToTargetRoom);
    if (!exitPoss || exitPoss.length === 0 || !directionToSafety) return;
    const center = AddDirectionToPosition(exitPoss[0], directionToSafety, this.RallyRange + 4);
    const terrain = room.getTerrain();
    for (let x = Math.max(1, center.x - this.RallyRange); x <= Math.min(48, center.x + this.RallyRange); x++)
      for (let y = Math.max(1, center.y - this.RallyRange); y <= Math.min(48, center.y + this.RallyRange); y++) {
        if (!IsWalkable(x, y, room, terrain)) continue;
        const pos = new RoomPosition(x, y, room.name);
        if (
          pos.lookFor(LOOK_SOURCES).length ||
          pos.lookFor(LOOK_MINERALS).length ||
          room.controller?.pos.isEqualTo(pos)
        )
          continue;
        this.queueSlots.push(pos);
      }
  }

  private AssignQueueSlots(): void {
    const group = this.GetGlobalCreepsInRole();
    const names = new Set(group.map(creep => creep.name));
    for (const name of this.queueAssignments.keys()) if (!names.has(name)) this.queueAssignments.delete(name);

    for (const creep of group) {
      if (this.queueAssignments.has(creep.name)) continue;
      const assigned = [...this.queueAssignments.values()];
      const available = this.queueSlots.filter(slot => !assigned.some(position => position.isEqualTo(slot)));
      const adjacent = available.filter(slot => assigned.some(position => position.isNearTo(slot)));
      for (const candidates of [adjacent, available]) {
        if (candidates.length === 0) continue;
        const atSlot = candidates.find(slot => creep.pos.isEqualTo(slot));
        if (atSlot) {
          this.queueAssignments.set(creep.name, atSlot);
          break;
        }
        const path = PathFinder.search(
          creep.pos,
          candidates.map(pos => ({ pos, range: 0 })),
          { roomCallback: roomName => this.colony.Rooms.get(roomName)?.StructuresCostMatrix ?? true },
        );
        const destination = path.path[path.path.length - 1];
        if (!path.incomplete && destination) {
          const slot = candidates.find(pos => pos.isEqualTo(destination));
          if (slot) {
            this.queueAssignments.set(creep.name, slot);
            break;
          }
        }
      }
    }
  }

  StartOfTick(): void {
    const flagPosition = this.SourceKeeperFlag && SerializeRoomPosition(this.SourceKeeperFlag.pos);
    if (flagPosition !== this.sourceKeeperFlagPosition) {
      this.sourceKeeperFlagPosition = flagPosition;
      if (this.AttackPhase !== 'Queue') this.AttackPhase = 'Queue';
      else {
        this.GenerateQueueSlots();
        this.GetGlobalCreepsInRole().forEach(creep => {
          if (creep.currentTask) creep.currentTask.isCompleteFlag = true;
        });
      }
    }
    if (this.AttackPhase === 'Queue') {
      if (this.queueSlots.length === 0 && flagPosition) this.GenerateQueueSlots();
      this.AssignQueueSlots();
    }
    this.AttackPhase = this.NextAttackPhase();
  }

  SearchRange = 10;
  SelectNextTask(creep: CreepExtra): CreepTask | null {
    if (this.SourceKeeperFlag === undefined) {
      return null;
    }

    if (this.AttackPhase === 'Queue') {
      const slot = this.queueAssignments.get(creep.name);
      return slot && !creep.pos.isEqualTo(slot) ? new Move(slot, 0) : null;
    }

    // No longer in Queue phase, move towards the target room if not already there
    if (creep.pos.roomName !== this.SourceKeeperFlag.pos.roomName) {
      return new Move(this.SourceKeeperFlag.pos, this.RallyRange);
    }

    // Attack any nearby Source Keeper enemies within the search range
    const enemies = creep.pos.findInRange(FIND_HOSTILE_CREEPS, this.SearchRange);
    for (const enemy of enemies)
      if (this.colony.Allies.includes(enemy.owner.username)) continue;
      else if (enemy.owner.username !== SOURCE_KEEPER_USERNAME) continue;
      else return new Attack(enemy);

    return null;
  }

  TickCreep(creep: CreepExtra): void {
    this.AttackOrHeal(creep);

    const slot = this.queueAssignments.get(creep.name);
    if (
      this.AttackPhase === 'Queue' &&
      creep.currentTask &&
      creep.currentTask.action === Move.action &&
      (!slot ||
        !(creep.currentTask as Move).toRoomPosition().isEqualTo(slot) ||
        (creep.currentTask as Move).minDistance !== 0)
    )
      creep.currentTask.isCompleteFlag = true;
  }
}
