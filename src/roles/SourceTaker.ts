/* eslint-disable max-classes-per-file */
import { Colony } from 'Colony';
// eslint-disable-next-line id-blacklist
import { any, some, sum } from 'lodash';
import { Dismantle, Move, Transfer } from 'tasks';
import type { CreepTask } from 'types/tasks';
import { MakeBody, Filters } from 'utils/Collections';
import { BodyCost, FromEdgeIntoRoom, InvertDirection } from 'utils/CreepUtils';
import { SerializeRoomPosition, DeserializeRoomPosition, PositionsAreAdjacent } from 'utils/Position';
import type { RoomPositionString } from 'types/position';
import { AddDirectionToPosition, FindClosestOfRoom, IsWalkable } from 'utils/RoomUtils';
import { CreepRoleBase } from './Role';
import type { CreepRole } from 'types/roles';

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

  BodyTypeOf(creep: Creep): keyof typeof this.BodyQuotas {
    return creep.getActiveBodyparts(HEAL) > 0 ? 'Tanks' : 'Siegers';
  }

  GetNewCreepBody(room: Room): BodyPartConstant[] {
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

  override OnSpawn(creep: Creep): void {
    creep.notifyWhenAttacked(false);
  }

  get SourceKeeperFlag(): Flag | undefined {
    return Game.flags.SourceKeeper;
  }

  DirectionToAttack?: DirectionConstant;
  RallyPoints?: RoomPositionString[];
  ResetRallyPoints(): RoomPositionString[] {
    // Generate the list of Rally Points
    if (!this.SourceKeeperFlag) return [];
    const rallyRoomName = FindClosestOfRoom(
      Array.from(this.colony.MyRooms, r => r.name),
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
    this.DirectionToAttack = InvertDirection(directionToInside);

    // Line the creeps up along the exits inside our rally room
    // If there are more creeps than exit points, we will create
    // multiple rows of creeps along the exits
    return this.MakeRallyPoints(rallyRoom, possibleExits, directionToInside);
  }

  AttackDuration = 100;
  LastAttackTime = 0;
  StartOfTick(): void {
    if (this.RallyPoints === undefined || this.RallyPoints.length === 0) this.RallyPoints = this.ResetRallyPoints();
    if (Game.time - this.LastAttackTime > this.AttackDuration) {
      this.Rallying =
        !this.DirectionToAttack ||
        !this.SourceKeeperFlag ||
        this.RallyPoints === undefined ||
        this.RallyPoints.length === 0 ||
        this.IsRoleUnderGlobalQuota() ||
        any(this.GetGlobalCreepsInRole(), c => !this.RallyPoints?.includes(SerializeRoomPosition(c.pos)));
      if (!this.Rallying) this.LastAttackTime = Game.time;
    }
  }

  override RoomTickEnd(room: Room): void {
    if (!room.EnableVisuals) return;
    if (!this.RallyPoints) return;
    for (const [idx, rallyPoint] of this.RallyPoints.entries()) {
      const pos = DeserializeRoomPosition(rallyPoint);
      room.visual.circle(pos.x, pos.y, { fill: 'transparent', radius: 0.5, stroke: 'yellow' });
      room.visual.text(idx.toString(), pos.x, pos.y, { color: 'yellow', font: 0.5 });
    }
  }

  MakeRallyPoints(
    rallyRoom: Room,
    possibleExits: RoomPosition[],
    directionToInside: DirectionConstant,
  ): RoomPositionString[] {
    const ret = [];

    while (ret.length < this.GetGlobalQuota()) {
      const exit = possibleExits.shift();
      if (!exit) {
        possibleExits = ret.map(p => DeserializeRoomPosition(p));
        continue;
      }
      const potentialSlot = AddDirectionToPosition(exit, directionToInside, 1);
      if (!potentialSlot) continue;
      if (!IsWalkable(potentialSlot.x, potentialSlot.y, rallyRoom)) continue;
      if (ret.length > 0 && !some(ret, point => PositionsAreAdjacent(DeserializeRoomPosition(point), potentialSlot))) {
        continue;
      }
      ret.push(SerializeRoomPosition(potentialSlot));
    }

    return ret;
  }

  Rallying = true;
  SelectNextTask(creep: Creep): CreepTask | null {
    if (!this.SourceKeeperFlag) return null;
    if (!this.DirectionToAttack) return null;
    if (this.Rallying) return this.RallyTask(creep);
    if (creep.pos.roomName !== this.SourceKeeperFlag.pos.roomName)
      return this.ChargeIntoRoom(creep, this.DirectionToAttack);
    return this.AttackRoomTask(creep);
  }

  // Return a Move in the attack direction (should be towards the exit tile)
  // This should clamp to the room boundaries, and result in a move to the exit tile
  // so long as we are 10 tiles away from the exit in the attack direction
  ChargeIntoRoom(creep: Creep, direction: DirectionConstant, maxDist = 10): CreepTask | null {
    const exitTile = AddDirectionToPosition(creep.pos, direction, maxDist);
    if (!exitTile) return null;
    return new Move(exitTile, 0);
  }

  AttackRoomTask(creep: Creep): CreepTask | null {
    if (!this.SourceKeeperFlag) return null;

    const bodyType = this.BodyTypeOf(creep);

    if (bodyType === 'Siegers') {
      const container = this.SourceKeeperFlag.pos.lookFor(LOOK_STRUCTURES).find(Filters.StructureContainer);
      if (container) {
        const rampart = container.pos.lookFor(LOOK_STRUCTURES).find(Filters.StructureRampart);
        if (rampart) return new Dismantle(rampart);
        return Transfer.Find(creep, { collectCandidates: [container], resourceTypes: RESOURCES_ALL });
      }
    }

    return new Move(this.SourceKeeperFlag.pos, 2);
  }

  RallyTask(creep: Creep): CreepTask | null {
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

  TickCreep(creep: Creep): void {
    this.AttackOrHeal(creep);

    if (
      this.Rallying &&
      creep.CurrentTask &&
      creep.CurrentTask instanceof Move &&
      creep.CurrentTask.toRoomPosition()
        .lookFor(LOOK_CREEPS)
        .find(c => c.id !== creep.id) !== undefined
    )
      creep.finishCurrentTask();

    // For siegers, block movement if in the source keeper room and injured
    if (!this.SourceKeeperFlag || this.BodyTypeOf(creep) !== 'Siegers') return;
    creep.BlockMovement = creep.pos.roomName === this.SourceKeeperFlag.pos.roomName && creep.hits < creep.hitsMax;
  }
}
