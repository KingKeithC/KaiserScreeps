/* eslint-disable max-classes-per-file */
import { CreepExtra } from 'CreepExtra';
import { Move } from 'tasks';
import { CreepTask } from 'tasks/types';
import { DeserializeRoomPosition, MakeBody, RoomPositionString, SerializeRoomPosition } from 'utils/Collections';
import { FromEdgeIntoRoom } from 'utils/CreepUtils';
import { AddDirectionToPosition, FindClosestOfRoom, IsWalkable } from 'utils/RoomUtils';
import { CreepRole, CreepRoleBase } from './Role';

/**
 * SwarmPhase represents a mutually exclusive step in a directed lifecycle for a creep role.
 * It contains logic for determining when the phase is complete, what task a creep
 * should perform during the phase, and what the next phase should be.
 */
interface SwarmPhase<T extends CreepRole> {
  tick(): void;
  selectTask(creep: CreepExtra): CreepTask | null;
  next(): SwarmPhase<T>;
  readonly last?: SwarmPhase<T>;
}

/**
 * SpawnPhase is the initial default phase for the SourceTaker role.
 * It waits for the SourceKeeperFlag to be defined, and uses it to set the initial rally point.
 * Then once the rally point is set, it waits for the global quota to be filled and transitions
 * to the Rally phase.
 */
class SpawnPhase implements SwarmPhase<SourceTaker> {
  rallyPoint?: RoomPositionString;
  constructor(private readonly role: SourceTaker) {}

  tick(): void {
    // If we don't have a SourceKeeper flag, we can't set a rally point yet.
    if (!this.role.SourceKeeperFlag) return;

    // Set a rally point in the centre of the closest room to the Source Keeper flag.
    if (this.rallyPoint) return;
    const myRooms = this.role.colony.MyRooms.map(r => r.name);
    const closestRoomName = FindClosestOfRoom(myRooms, this.role.SourceKeeperFlag.pos.roomName);
    if (!closestRoomName) return;
    this.rallyPoint = SerializeRoomPosition(new RoomPosition(25, 25, closestRoomName));
  }

  selectTask(creep: CreepExtra): CreepTask | null {
    return this.rallyPoint ? new Move(this.rallyPoint, 0) : new Move(new RoomPosition(25, 25, creep.pos.roomName), 20);
  }

  next(): SwarmPhase<SourceTaker> {
    if (!this.role.SourceKeeperFlag) return this;
    if (!this.rallyPoint) return this;
    if (this.role.IsRoleUnderGlobalQuota()) return this;
    // eslint-disable-next-line @typescript-eslint/no-use-before-define
    return new RallyPhase(this.role, this);
  }
}

/**
 * RallyPhase is the main phase that we will be in most of the time while spawning and
 * waiting for the spawned creeps to reach the rally point.
 */
class RallyPhase implements SwarmPhase<SourceTaker> {
  queueAssignments: Map<Id<Creep>, RoomPositionString> = new Map();
  constructor(
    private readonly role: SourceTaker,
    public readonly last: SpawnPhase,
  ) {}

  get rallyPoint(): RoomPosition {
    // The rally point should already be set, so we can safely deserialize it.
    if (!this.last.rallyPoint) throw new Error('Rally point is not set');
    return DeserializeRoomPosition(this.last.rallyPoint);
  }

  get sourceKeeperFlag(): Flag {
    // The source keeper flag should already be set, so we can safely return it.
    if (!this.role.SourceKeeperFlag) throw new Error('Source Keeper flag is not set');
    return this.role.SourceKeeperFlag;
  }

  get unassignedCreeps(): CreepExtra[] {
    return this.role.GetGlobalCreepsInRole().filter(creep => !this.queueAssignments.has(creep.id));
  }

  tick(): void {
    const creeps = this.role.GetGlobalCreepsInRole();
    const liveCreepIds = new Set(creeps.map(creep => String(creep.id)));
    for (const creepId of this.queueAssignments.keys())
      if (!liveCreepIds.has(String(creepId))) this.queueAssignments.delete(creepId);

    const rallyRoom = this.role.colony.Rooms.get(this.rallyPoint.roomName) ?? Game.rooms[this.rallyPoint.roomName];
    if (!rallyRoom) return;
    const exitToTargetRoom = rallyRoom.findExitTo(this.sourceKeeperFlag.pos.roomName);
    if (!exitToTargetRoom || exitToTargetRoom === ERR_NO_PATH || exitToTargetRoom === ERR_INVALID_ARGS) return;
    const possibleExits = rallyRoom.find(exitToTargetRoom);
    const directionToSafety = FromEdgeIntoRoom(exitToTargetRoom);
    if (!possibleExits || possibleExits.length === 0 || !directionToSafety || creeps.length === 0) return;

    // Line the creeps up along the exits inside our rally room
    // If there are more creeps than exit points, we will create
    // multiple rows of creeps along the exits
    const rows = Math.ceil(creeps.length / possibleExits.length);
    for (const yoff of Array.from({ length: rows }, (_, i) => i))
      for (const exit of possibleExits) {
        const potentialSlot = AddDirectionToPosition(exit, directionToSafety, 1 + yoff);
        if (!potentialSlot) continue;
        if (!IsWalkable(potentialSlot.x, potentialSlot.y, rallyRoom)) continue;

        const creepPendingAssignment = potentialSlot.findClosestByPath(
          creeps.filter(creep => !this.queueAssignments.has(creep.id)),
        );
        if (!creepPendingAssignment) continue;

        // Assign the creep to this potential slot
        this.queueAssignments.set(creepPendingAssignment.id, SerializeRoomPosition(potentialSlot));
      }
  }

  selectTask(creep: CreepExtra): CreepTask | null {
    // If the creep has no assigned slot, defer to the last phase's task selection
    const assignedSlot = this.queueAssignments.get(creep.id);
    if (!assignedSlot) return this.last.selectTask(creep);

    // If the if not in their assigned slot, move there
    const slotPos = DeserializeRoomPosition(assignedSlot);
    if (!slotPos.isEqualTo(creep.pos)) return new Move(slotPos, this.role.RallyDistance);

    // Otherwise, the creep is in its assigned slot, do nothing
    return null;
  }

  next(): SwarmPhase<SourceTaker> {
    const globalQuota = this.role.GetGlobalQuota();
    if (this.queueAssignments.size < globalQuota) {
      this.queueAssignments.clear();
      return this;
    }

    if (this.queueAssignments.size < globalQuota) {
      this.queueAssignments.clear();
      return this;
    }

    // Ensure each creep is in their assigned queue slot, and not fatigued
    for (const [creepId, slot] of this.queueAssignments.entries()) {
      const creep = Game.getObjectById(creepId);
      if (!creep) return this;
      if (!DeserializeRoomPosition(slot).isEqualTo(creep.pos) || creep.fatigue > 0) return this;
    }
    // eslint-disable-next-line @typescript-eslint/no-use-before-define
    return new AttackPhase(this.role, this);
  }
}

class AttackPhase implements SwarmPhase<SourceTaker> {
  constructor(
    private readonly role: SourceTaker,
    public readonly last: RallyPhase,
  ) {}

  tick(): void {
    // Noop
  }

  selectTask(): CreepTask | null {
    return new Move(this.last.sourceKeeperFlag.pos, this.role.RallyDistance);
  }

  next(): SwarmPhase<SourceTaker> {
    if (this.role.GetGlobalCreepsInRole().length === 0) return this.last;
    return this;
  }
}

export class SourceTaker extends CreepRoleBase implements CreepRole {
  override roleName = 'SourceTaker';
  override groupName = 'Warriors';
  override priority = 30;

  Quota = 4;
  RallyRange = 3;
  SearchRange = 10;

  override GetGlobalQuota = () => this.Quota;
  GetMinQuota(): number {
    return this.SourceKeeperFlag !== undefined ? this.Quota : 0;
  }

  IsSpawnNeeded(): boolean {
    return this.SourceKeeperFlag !== undefined;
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

  AttackPhase: SwarmPhase<SourceTaker> = new SpawnPhase(this);
  StartOfTick(): void {
    // Switch the attack phase if it's done
    this.AttackPhase = this.AttackPhase.next();

    // Tick the current attack phase
    this.AttackPhase.tick();
  }

  SelectNextTask(creep: CreepExtra): CreepTask | null {
    if (!this.AttackPhase) return null;
    return this.AttackPhase.selectTask(creep);
  }

  TickCreep(creep: CreepExtra): void {
    this.AttackOrHeal(creep);
  }
}
