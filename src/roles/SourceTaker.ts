/* eslint-disable max-classes-per-file */
import { Colony } from 'Colony';
import { CreepExtra } from 'CreepExtra';
// eslint-disable-next-line id-blacklist
import { any, sum } from 'lodash';
import { RoomExtra } from 'RoomExtra';
import { Dismantle, Move, Transfer } from 'tasks';
import { CreepTask } from 'tasks/types';
import {
  DeserializeRoomPosition,
  Filters,
  MakeBody,
  RoomPositionString,
  SerializeRoomPosition,
} from 'utils/Collections';
import { BodyCost, FromEdgeIntoRoom, InvertDirection } from 'utils/CreepUtils';
import { AddDirectionToPosition, FindClosestOfRoom, IsWalkable } from 'utils/RoomUtils';
import { CreepRole, CreepRoleBase } from './Role';

export class SourceTaker extends CreepRoleBase implements CreepRole {
  override roleName = 'SourceTaker';
  override groupName = 'Warriors';
  override priority = 30;

  RallyRange = 3;
  SearchRange = 10;

  BodyQuotas = {
    Tanks: { Body: MakeBody([MOVE, 6], [ATTACK, 6], [HEAL, 6]), Count: 4 },
    Siegers: { Body: MakeBody([MOVE, 15], [WORK, 6], [CARRY, 9]), Count: 2 },
  };

  override GetGlobalQuota = () => this.Quota;
  GetMinQuota = () => this.Quota;

  readonly Quota: number;
  constructor(colony: Colony) {
    super(colony);
    this.Quota = sum(Object.values(this.BodyQuotas).map(bq => bq.Count));
  }

  IsSpawnNeeded(): boolean {
    return this.SourceKeeperFlag !== undefined;
  }

  BodyTypeOf(creep: CreepExtra): keyof typeof this.BodyQuotas {
    return creep.getActiveBodyparts(HEAL) > 0 ? 'Tanks' : 'Siegers';
  }

  GetNewCreepBody(room: RoomExtra): BodyPartConstant[] {
    const aliveBodies: { [key: string]: number } = {};
    for (const c of this.GetGlobalCreepsInRole()) {
      const bodyType = this.BodyTypeOf(c);
      aliveBodies[bodyType] = (aliveBodies[bodyType] ?? 0) + 1;
    }

    if (
      (aliveBodies.Tanks ?? 0) < this.BodyQuotas.Tanks.Count &&
      room.energyCapacityAvailable >= BodyCost(this.BodyQuotas.Tanks.Body)
    )
      return this.BodyQuotas.Tanks.Body;
    else if (
      (aliveBodies.Siegers ?? 0) < this.BodyQuotas.Siegers.Count &&
      room.energyCapacityAvailable >= BodyCost(this.BodyQuotas.Siegers.Body)
    )
      return this.BodyQuotas.Siegers.Body;

    // Default
    return this.BodyQuotas.Tanks.Body;
  }

  override OnSpawn(creep: CreepExtra): void {
    creep.notifyWhenAttacked(false);
    creep.EnableSwitchMoveMode = false;
  }

  get SourceKeeperFlag(): Flag | undefined {
    return Game.flags.SourceKeeper;
  }

  DirectionFromRally?: DirectionConstant;
  RallyPoints?: RoomPositionString[];
  ResetRallyPoints(): RoomPositionString[] {
    // Generate the list of Rally Points
    if (!this.SourceKeeperFlag) return [];
    const rallyRoomName = FindClosestOfRoom(
      this.colony.MyRooms.map(r => r.name),
      this.SourceKeeperFlag.pos.roomName,
    );
    if (!rallyRoomName) return [];
    const rallyRoom = this.colony.Rooms.get(rallyRoomName) ?? Game.rooms[rallyRoomName];
    if (!rallyRoom) return [];
    const exitToTargetRoom = rallyRoom.findExitTo(this.SourceKeeperFlag.pos.roomName);
    if (!exitToTargetRoom || exitToTargetRoom === ERR_NO_PATH || exitToTargetRoom === ERR_INVALID_ARGS) return [];
    const possibleExits = rallyRoom.find(exitToTargetRoom);
    const directionToInside = FromEdgeIntoRoom(exitToTargetRoom);
    if (!possibleExits || possibleExits.length === 0 || !directionToInside) return [];
    this.DirectionFromRally = InvertDirection(directionToInside);

    // Line the creeps up along the exits inside our rally room
    // If there are more creeps than exit points, we will create
    // multiple rows of creeps along the exits
    return Array.of(...this.MakeRallyPoints(rallyRoom, possibleExits, directionToInside));
  }

  AttackDuration = 100;
  LastAttackTime = 0;
  StartOfTick(): void {
    this.RallyPoints ??= this.ResetRallyPoints();
    if (Game.time - this.LastAttackTime > this.AttackDuration) {
      this.Rallying =
        !this.DirectionFromRally ||
        !this.SourceKeeperFlag ||
        this.RallyPoints === undefined ||
        this.RallyPoints.length === 0 ||
        this.IsRoleUnderGlobalQuota() ||
        any(this.GetGlobalCreepsInRole(), c => !this.RallyPoints?.includes(SerializeRoomPosition(c.pos)));
      if (!this.Rallying) this.LastAttackTime = Game.time;
    }
  }

  *MakeRallyPoints(
    rallyRoom: Room,
    possibleExits: RoomPosition[],
    directionToInside: DirectionConstant,
  ): IterableIterator<RoomPositionString> {
    const rows = Math.ceil(this.GetGlobalQuota() / possibleExits.length);
    for (const yoff of Array.from({ length: rows }, (_, i) => i))
      for (const exit of possibleExits) {
        const potentialSlot = AddDirectionToPosition(exit, directionToInside, 1 + yoff);
        if (!potentialSlot) continue;
        if (!IsWalkable(potentialSlot.x, potentialSlot.y, rallyRoom)) continue;
        yield SerializeRoomPosition(potentialSlot);
      }
  }

  Rallying = true;
  SelectNextTask(creep: CreepExtra): CreepTask | null {
    if (!this.SourceKeeperFlag) return null;
    if (this.IsRoleUnderGlobalQuota()) return this.RallyTask(creep);
    if (this.Rallying) return this.RallyTask(creep);
    if (!this.DirectionFromRally) return null;

    // Move to the exit
    if (creep.pos.roomName !== this.SourceKeeperFlag.pos.roomName)
      return new Move(AddDirectionToPosition(creep.pos, this.DirectionFromRally, 1), 0);

    // We should have visibility on the target room now
    return this.AttackRoomTask(creep);
  }

  AttackRoomTask(creep: CreepExtra): CreepTask | null {
    if (!this.SourceKeeperFlag) return null;

    const bodyType = this.BodyTypeOf(creep);

    if (bodyType === 'Siegers') {
      const container = this.SourceKeeperFlag.pos.lookFor(LOOK_STRUCTURES).find(Filters.StructureContainer);
      if (container) {
        const rampart = container.pos.lookFor(LOOK_STRUCTURES).find(Filters.StructureRampart);
        if (rampart) return new Dismantle(rampart);
        return Transfer.collect(creep, container, RESOURCES_ALL);
      }
    }

    return new Move(this.SourceKeeperFlag.pos, 2);
  }

  RallyTask(creep: CreepExtra): CreepTask | null {
    if (!this.RallyPoints || this.RallyPoints.length === 0) return null;
    const otherCreepPositions = new Set(
      this.GetGlobalCreepsInRole()
        .filter(other => other.id !== creep.id)
        .map(other => SerializeRoomPosition(other.pos)),
    );
    const occupiedRallyPoints = this.RallyPoints.filter(point => otherCreepPositions.has(point)).map(point =>
      DeserializeRoomPosition(point),
    );
    const available = this.RallyPoints.filter(point => !otherCreepPositions.has(point)).map(point =>
      DeserializeRoomPosition(point),
    );
    const adjacent = available.filter(point =>
      occupiedRallyPoints.some(other => point.roomName === other.roomName && point.getRangeTo(other) === 1),
    );
    const rallyPoint = (adjacent.length > 0 ? adjacent : available)[0];
    if (!rallyPoint || creep.pos.isEqualTo(rallyPoint)) return null;
    return new Move(rallyPoint, 0);
  }

  TickCreep(creep: CreepExtra): void {
    this.AttackOrHeal(creep);
  }
}
