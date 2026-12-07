import type { CreepRole } from 'types/roles';
import { SerializeRoomPosition, Sorts } from 'utils/Collections';
import { BodyCost } from 'utils/CreepUtils';

interface SpawnableRoleDetails {
  role: CreepRole;
  name: Creep['name'];
  body: BodyPartConstant[];
  available: Room['energyAvailable'];
  needed: number;
  roomQuota: number;
  roomCount: number;
  timeSinceLastSpawn: number;
  globalQuota?: number;
  globalCount: number;
}

declare global {
  interface RoomMemory {
    lastSpawnTick?: Record<CreepRole['roleName'], Game['time']>;
  }

  interface Room {
    LastSpawnTick(roleName: CreepRole['roleName']): Game['time'];
    SetLastSpawnTick(roleName: CreepRole['roleName'], value: Game['time']): void;
    GetSpawnableRoles(): SpawnableRoleDetails[];
    CheckSpawns(): void;
    TrySpawnRole(role: CreepRole, name: Creep['name'], body: BodyPartConstant[]): boolean;
  }
}

Object.defineProperties(Room.prototype, {
  LastSpawnTick: {
    configurable: true,
    value(this: Room, roleName: CreepRole['roleName']): Game['time'] {
      return ((this.memory.lastSpawnTick ??= {})[roleName] ??= 0);
    },
  },
  SetLastSpawnTick: {
    configurable: true,
    value(this: Room, roleName: CreepRole['roleName'], value: Game['time']): void {
      (this.memory.lastSpawnTick ??= {})[roleName] = value;
    },
  },
});

Room.prototype.GetSpawnableRoles = function (this: Room): SpawnableRoleDetails[] {
  const rolesSpawnable: SpawnableRoleDetails[] = [];
  const available = this.energyAvailable;
  for (const role of Object.values(this.colony.Roles)) {
    // Affordability is the cheapest rejection, and most ticks the room cannot afford any body.
    const body = role.GetNewCreepBody(this);
    const needed = BodyCost(body);
    if (available < needed) continue;
    if (role.IsRoleUnderGlobalQuota() && role.IsRoleUnderRoomQuota(this) && role.IsSpawnNeeded(this)) {
      const name = `${role.GetNewCreepName(this)}, ${role.roleName}`;
      rolesSpawnable.push({
        role,
        name,
        body,
        available,
        needed,
        globalQuota: role.GetGlobalQuota(),
        globalCount: role.GetGlobalCreepsInRole().length,
        roomQuota: role.GetRoomQuota(this),
        roomCount: role.GetRoomCreepsInRole(this).length,
        timeSinceLastSpawn: Game.time - this.LastSpawnTick(role.roleName),
      });
    }
  }
  return rolesSpawnable;
};

Room.prototype.CheckSpawns = function (this: Room): void {
  const state = this.TickCache;
  if (state.spawnBlocked) return;

  const maxSpawns = this.find(FIND_MY_SPAWNS, { filter: s => !s.spawning }).length;
  if (maxSpawns === 0) {
    this.log.info('All spawns are in use.', { '<rate>': 20 });
    state.spawnBlocked = true;
    return;
  }

  const spawnable = this.GetSpawnableRoles().sort(Sorts.RolePriorityAsc);
  if (spawnable.length === 0) {
    state.spawnBlocked = true;
    return;
  }

  let completedSpawns = 0;
  this.log.info('Attempting Spawns.', {
    spawnable: spawnable.map(s => [s.role.roleName, s.name]),
    completedSpawns,
    maxSpawns,
  });

  for (const {
    role,
    name,
    body,
    available,
    needed,
    roomCount,
    roomQuota,
    timeSinceLastSpawn,
    globalQuota,
    globalCount,
  } of spawnable) {
    const success = this.TrySpawnRole(role, name, body);
    if (!success) {
      this.log.crit('Spawn failed despite having enough energy.', {
        '<role>': role,
        priority: role.priority,
        roomCount,
        roomQuota,
        timeSinceLastSpawn,
        available,
        needed,
        globalQuota,
        globalCount,
      });
      continue;
    }

    this.log.info('Spawn scheduled successfully.', {
      '<role>': role,
      priority: role.priority,
      roomCount,
      roomQuota,
      timeSinceLastSpawn,
      available,
      needed,
      globalQuota,
      globalCount,
    });
    this.SetLastSpawnTick(role.roleName, Game.time);
    role.OnSpawnScheduled(this, name);

    // If we used up all the spawn points, then return early.
    if (++completedSpawns >= maxSpawns) {
      state.spawnBlocked = true;
      return;
    }
  }
};

Room.prototype.TrySpawnRole = function (
  this: Room,
  role: CreepRole,
  name: Creep['name'],
  body: BodyPartConstant[],
): boolean {
  for (const sp of this.find(FIND_MY_SPAWNS, { filter: s => !s.spawning })) {
    // Get directions to surrounding roads
    const nearbyRoads = sp.pos.findInRange(this.Roads, 1).map(nr => sp.pos.getDirectionTo(nr.pos.x, nr.pos.y));

    // Try to do the spawn
    const result = sp.spawnCreep(body, name, {
      directions: nearbyRoads.length > 0 ? nearbyRoads : undefined,
      memory: {
        room: this.name,
        role: role.roleName,
        stuckTicks: 0,
        lastPos: SerializeRoomPosition(sp.pos),
        spawning: true,
      },
    });
    return result === OK;
  }
  return false;
};
