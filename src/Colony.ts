import { Attacker } from 'roles/Attacker';
import { Claimer } from 'roles/Claimer';
import { Defender } from 'roles/Defender';
import { Miner } from 'roles/Miner';
import { CreepRoleBase } from 'roles/Role';
import type { CreepRole } from 'types/roles';
import { Scout } from 'roles/Scout';
import { Worker } from 'roles/Worker';
import { SourceTaker } from 'roles/SourceTaker';
import { Hauler } from 'roles/Hauler';
import { GetColonyStats } from 'Stats';
import type { ColonyStats } from 'types/stats';
import { TaskPrototypes, Transfer } from 'tasks';
import type { CreepTask, TaskClass } from 'types/tasks';
import { LogisticsSystem } from 'logistics/LogisticsSystem';
import { TradingSystem } from 'Trading';
import { AssignedTasksWithEntity, FmtRatios, TasksOfEntities } from 'utils/Collections';
import { ErrorMapper } from 'utils/ErrorMapper';
import { Logger } from 'utils/Logger';
import { IsAHighway } from 'utils/RoomUtils';
import { GetProfilerTargets } from 'profiling/ProfilerTargets.generated';
import { INVADER_USERNAME, RoomPathCosts } from 'Data';
import { ResourceContainer } from 'types/position';
import { flatten } from 'lodash';

declare global {
  interface Memory {
    profiler: object;
    rooms: Record<Room['name'], RoomMemory>;
    flags: Record<Flag['name'], FlagMemory>;
    creeps: Record<Creep['name'], CreepMemory>;
    globalEnableProfiling?: boolean;
    globalEnableErrorMapper?: boolean;
    globalEnablePathVisuals?: boolean;
    globalEnableMemHack?: boolean;
    clearTasksOnReset?: boolean;
    scoutInterval?: number;
    username?: Owner['username'];
    colonyStateReportFrequency?: number;
    cpuSkipRatio?: number;
    minCpuBucket?: number;
    allies?: Owner['username'][];
    rivals?: Owner['username'][];
    maxStuckTicks?: number;
    maxAvoidTicks?: number;
  }
}

declare const global: { Colony: Colony; Memory?: Memory; RawMemory: RawMemory };

export class Colony {
  readonly Roles: { [name in CreepRole['roleName']]: CreepRoleBase } = {
    Miner: new Miner(this),
    Worker: new Worker(this),
    Defender: new Defender(this),
    Scout: new Scout(this),
    Attacker: new Attacker(this),
    Claimer: new Claimer(this),
    SourceTaker: new SourceTaker(this),
    Hauler: new Hauler(this),
  } as const;

  // Lookup a role from the registry, and throw an error if not found
  GetRole(roleName: string): CreepRole {
    const role = this.Roles[roleName];
    if (!role) {
      // It's a game breaking error to have no role
      this.log.crit('Role is not in registry.', { roleName });
    }
    return role;
  }

  readonly Creeps: Map<string, Creep> = new Map();
  readonly Rooms: Map<string, Room> = new Map();
  readonly Logistics = new LogisticsSystem();

  private readonly log = new Logger(this);

  get username(): string | undefined {
    if (Memory.username !== undefined) return Memory.username;

    const username =
      Object.values(Game.creeps).find(creep => creep.my)?.owner.username ??
      Object.values(Game.structures)[0]?.owner?.username ??
      Object.values(Game.rooms).find(room => room.controller?.my)?.controller?.owner?.username;

    if (username !== undefined) Memory.username = username;
    return username;
  }

  Trading = new TradingSystem(this);

  private WrapWithProfiling(lambda: () => void): () => void {
    if (!this.GlobalEnableProfiling) return lambda;

    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-var-requires
    const profiler = require('./screeps-profiler');

    // Register Profiler only if enabled.
    /* eslint-disable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access */
    // Runtime registries go first so their labels (role names, task actions) are used in output.
    const registered = new Set<unknown>();
    const register = (target: object, label: string) => {
      // Task prototypes are registered directly, so key on the prototype to avoid wrapping methods twice.
      const key: unknown = typeof target === 'function' ? (target.prototype ?? target) : target;
      if (registered.has(key)) return;
      registered.add(key);
      profiler.registerClass(target, label);
    };
    for (const [name, role] of Object.entries(this.Roles)) register(role.constructor, name);
    for (const [action, taskPrototype] of TaskPrototypes) register(taskPrototype, action);
    register(Colony, 'Colony');
    for (const [label, target] of GetProfilerTargets()) register(target, label);
    profiler.enable();
    // eslint-disable-next-line @typescript-eslint/no-unsafe-return
    return () => profiler.wrap(lambda);
    /* eslint-enable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access */
  }

  private WrapWithErrorMapper(lambda: () => void): () => void {
    if (!this.GlobalEnableErrorMapper) return lambda;
    return ErrorMapper.wrapLoop(lambda);
  }

  private WrapWithMemHack(lambda: () => void): () => void {
    if (!this.GlobalEnableMemHack) return lambda;

    let memory: Memory | undefined;
    let lastTick: number | undefined;

    return () => {
      if (lastTick && lastTick + 1 === Game.time && memory) {
        // Use the cached global memory if the last tick was the previous tick.
        delete global.Memory;
        global.Memory = memory;
      } else {
        // Initialize global memory cache with existing memory
        memory = global.Memory;
      }
      lastTick = Game.time;

      // Run the main loop
      lambda();

      // eslint-disable-next-line no-underscore-dangle
      (RawMemory as RawMemory & { _parsed?: Memory })._parsed = memory;
    };
  }

  get Allies(): string[] {
    return (Memory.allies ??= []);
  }
  get Rivals(): string[] {
    return (Memory.rivals ??= []);
  }
  get CpuSkipRatio(): number {
    return (Memory.cpuSkipRatio ??= 0.75);
  }
  get MinCpuBucket(): number {
    return (Memory.minCpuBucket ??= 100);
  }
  get LogFormat() {
    return (Memory.logFormat ??= Logger.DefaultLogFormat);
  }
  set LogFormat(value) {
    Memory.logFormat = value;
  }
  get LogLevelName() {
    return (Memory.logLevelName ??= Logger.DefaultLogLevelName);
  }
  set LogLevelName(value) {
    Memory.logLevelName = value;
  }
  get GlobalEnableProfiling() {
    return (Memory.globalEnableProfiling ??= false);
  }
  set GlobalEnableProfiling(value) {
    Memory.globalEnableProfiling = value;
  }
  get GlobalEnableErrorMapper() {
    return (Memory.globalEnableErrorMapper ??= true);
  }
  set GlobalEnableErrorMapper(value) {
    Memory.globalEnableErrorMapper = value;
  }
  get GlobalEnableMemHack() {
    return (Memory.globalEnableMemHack ??= true);
  }
  get ColonyStateReportFrequency(): number {
    return (Memory.colonyStateReportFrequency ??= 1000);
  }
  get ScoutInterval(): number {
    return (Memory.scoutInterval ??= CREEP_LIFE_TIME * 2);
  }
  get ClearTasksOnReset(): boolean {
    return (Memory.clearTasksOnReset ??= false);
  }
  get MaxStuckTicks(): number {
    return (Memory.maxStuckTicks ??= 5);
  }
  get MaxAvoidTicks(): number {
    return (Memory.maxAvoidTicks ??= 5);
  }

  get IsSimulation(): boolean {
    return 'sim' in Game.rooms;
  }

  IsAlly(username: string): boolean {
    return this.Allies.includes(username);
  }

  IsRival(username: string): boolean {
    return this.Rivals.includes(username);
  }

  /**
   * Return a cost for map-level route finding to the specified room.
   *
   * Lower cost values indicate more favorable rooms for pathfinding.
   * Infinity means unpathable.
   *
   * @param roomName The name of the room for which the cost is being calculated.
   * @param ownedRoomCost Pathfinding cost for rooms owned by the player.
   * @param highwayRoomCost Pathfinding cost for highway rooms.
   * @param neverVisitedCost Pathfinding cost for rooms that have never been visited.
   * @param neutralRoomCost Pathfinding cost for neutral rooms.
   * @param allyRoomCost Pathfinding cost for rooms owned by allies.
   * @param rivalRoomCost Pathfinding cost for rooms owned by rivals.
   * @returns The calculated pathfinding cost for the specified room.
   */
  RoomCostCallback(
    roomName: string,
    ownedRoomCost: number = RoomPathCosts.Owned,
    claimedRoomCost: number = RoomPathCosts.Claimed,
    otherOwnedRoomCost: number = RoomPathCosts.OtherOwned,
    highwayRoomCost: number = RoomPathCosts.Highway,
    neutralRoomCost: number = RoomPathCosts.Neutral,
    neverVisitedCost: number = RoomPathCosts.NeverSeen,
    allyRoomCost: number = RoomPathCosts.Ally,
    rivalRoomCost: number = RoomPathCosts.Rival,
    invaderRoomCost: number = RoomPathCosts.Invader,
  ): number {
    const isClaimed = (name: Room['name']) => this.AllClaimedNearby.has(name) || this.HasClaimFlagInRoom(name);

    const room = Game.rooms[roomName];
    if (room) {
      if (room.My) return ownedRoomCost;
      if (isClaimed(roomName)) return claimedRoomCost;
      if (room.Owner && this.IsAlly(room.Owner)) return allyRoomCost;
      if (room.Owner && room.Owner === INVADER_USERNAME) return invaderRoomCost;
      if (room.Owner && this.IsRival(room.Owner)) return rivalRoomCost;
      if (room.Owner) return otherOwnedRoomCost;
      if (IsAHighway(roomName)) return highwayRoomCost;
      if (!room.Owner) return neutralRoomCost;
      return neverVisitedCost;
    } else {
      // Lookup saved memory for the room.
      const mem = Memory.rooms[roomName];
      if (mem && mem.owner === this.username) return ownedRoomCost;
      if (isClaimed(roomName)) return claimedRoomCost;
      if (mem && mem.owner && this.IsAlly(mem.owner)) return allyRoomCost;
      if (mem && mem.owner && mem.owner === INVADER_USERNAME) return invaderRoomCost;
      if (mem && mem.owner && this.IsRival(mem.owner)) return rivalRoomCost;
      if (mem && mem.owner) return otherOwnedRoomCost;
      if (IsAHighway(roomName)) return highwayRoomCost;
      if (mem && !mem.owner) return neutralRoomCost;
      return neverVisitedCost;
    }
  }

  /**
   *
   * Return a cost matrix for pathing inside the specified room.
   *
   * Values in the matrix are movement costs for each position in the room.
   * 0 means use the default value from the underlying terrain.
   * 255 means unwalkable.
   * Lower values indicate more favorable positions for pathfinding.
   *
   * @param roomName The name of the room for which the cost matrix is being requested.
   * @param matrix The current cost matrix for the room.
   * @param avoidCreeps Whether to account for creeps in the cost matrix.
   * @returns The updated cost matrix, or void if no changes are made.
   */
  RoomCostMatrixMapper(roomName: string, matrix: CostMatrix, avoidCreeps = true): CostMatrix | void {
    const visibleRoom = Game.rooms[roomName];

    // Non visible rooms return the current matrix as is.
    if (!visibleRoom) return matrix;

    // If the room is visible, return either the structure matrix or the creeps
    // matrix depending on whether we need to account for creeps.
    return avoidCreeps ? visibleRoom.CreepsCostMatrix : visibleRoom.StructuresCostMatrix;
  }

  OnGlobalReset(): void {
    // Makes this object accessible as `Colony.whatever()` in the console.
    global.Colony = this;

    // Initialize global memory
    Memory.creeps ??= {};
    Memory.rooms ??= {};
    Memory.flags ??= {};
    Memory.terminals ??= {};
    Memory.scoutInterval ??= CREEP_LIFE_TIME * 2;

    this.RefreshCaches();

    if (!this.IsSimulation) {
      if (this.ClearTasksOnReset) this.UnassignAllTasks();

      if (Memory.stats !== undefined && Memory.stats.data !== undefined)
        // Existing:
        // eslint-disable-next-line camelcase
        Memory.stats.data.program_reset_time_ticks = Game.time;
      else Memory.stats = GetColonyStats(this);
    }

    this.log.crit('Global state reset.', {
      isSimulation: this.IsSimulation,
      profilingEnabled: this.GlobalEnableProfiling,
      errorMapperEnabled: this.GlobalEnableErrorMapper,
      memHackEnabled: this.GlobalEnableMemHack,
      clearTasksOnReset: this.ClearTasksOnReset,
    });
  }

  // This function is rarely invoked (hundreds of ticks between); when globals reset or code is uploaded.
  // What is returned from this is cached, but is subject to periodic refreshes.
  // Also if too much data is cached, it may cause GC to run more frequently.
  public GetMainLoop(): () => void {
    this.OnGlobalReset();
    // Resolved at call time so the profiler's wrapper on MainLoop is used.
    return this.WrapWithMemHack(this.WrapWithProfiling(this.WrapWithErrorMapper(() => this.MainLoop())));
  }

  MyRooms: Set<Room> = new Set();
  OtherRooms: Set<Room> = new Set();
  MyCreeps: Set<Creep> = new Set();

  private readonly structureCostMatrices = new Map<string, CostMatrix>();

  GetStructureCostMatrix(roomName: string): CostMatrix | undefined {
    return this.structureCostMatrices.get(roomName);
  }

  SetStructureCostMatrix(roomName: string, matrix: CostMatrix): CostMatrix {
    this.structureCostMatrices.set(roomName, matrix);
    return matrix;
  }

  ClearStructureCostMatrix(roomName: string): void {
    this.structureCostMatrices.delete(roomName);
  }

  private lastRefreshCaches = 0;
  private RefreshCaches(): void {
    // Prevent a wasteful double refresh on global resets
    if (this.lastRefreshCaches === Game.time) return;
    this.lastRefreshCaches = Game.time;
    this.claimedNearbyTick = -1;

    this.Rooms.clear();
    this.Creeps.clear();
    this.MyRooms.clear();
    this.OtherRooms.clear();
    this.MyCreeps.clear();
    for (const name in Game.creeps) {
      Memory.creeps[name] ??= { room: 'sim', role: name.split(', ')[1] };
      const creep = Game.creeps[name];
      if (creep.my) {
        this.Creeps.set(name, creep);
        this.MyCreeps.add(creep);
      }
    }

    for (const name in Game.rooms) {
      const room = Game.rooms[name];
      if (room.controller === undefined || room.controller.owner === undefined || room.controller.my) {
        this.Rooms.set(name, room);
        if (room.controller?.my) this.MyRooms.add(room);
        else this.OtherRooms.add(room);
      }
    }
  }

  ShouldSkipTick(): boolean {
    const skip = Game.cpu.bucket < this.MinCpuBucket;
    if (skip)
      this.log.warn('CPU bucket too low, skipping actions.', {
        bucket: Game.cpu.bucket,
        MinCpuBucket: this.MinCpuBucket,
      });

    return skip;
  }

  // Stats are only fetched evey ~90 seconds, so we only need to update them infrequently
  StatsFrequency = 8;

  // This is the effectively the loop function invoked each tick.
  private MainLoop(): void {
    if (this.ShouldSkipTick()) return;

    this.StartOfTick();

    for (const room of this.Rooms.values()) room.StartOfTick();
    for (const role of Object.values(this.Roles)) role.StartOfTick();
    for (const creep of this.MyCreeps) creep.StartOfTick();

    this.Rooms.forEach(room => room.Main());

    for (const creep of this.MyCreeps) creep.EndOfTick();
    for (const role of Object.values(this.Roles)) role.EndOfTick();
    for (const room of this.Rooms.values()) room.EndOfTick();

    this.EndOfTick();
  }

  private StartOfTick(): void {
    this.RefreshCaches(); // Must be called before any Creep/Room access on the colony
    this.Logistics.BeginTick(this.FlatMapOverWorkableRooms(room => [room.name]));
    this.ReserveAssignedCollections();
    this.CleanupStaleFlags();
    this.TryGeneratingPixel();
    this.Trading.StartOfTick();
  }

  private EndOfTick(): void {
    // Periodically print a report with the state of the colony.
    if (Game.time % this.ColonyStateReportFrequency === 0) this.ColonyStateReport();

    // Update colony stats
    if (!this.IsSimulation && Game.time % this.StatsFrequency === 0) this.stats = GetColonyStats(this);
  }

  /**
   *
   * Run a mapping function over each visible room we either own or claim.
   *
   * Flatten and return the results.
   *
   * @param mapper The mapping function to apply to each workable room.
   * @returns The flattened array of results from applying the mapping function to each workable room.
   */
  FlatMapOverWorkableRooms<T>(mapper: (room: Room) => T[]): T[] {
    const results: T[] = [];
    const mapped = new Set<string>();

    const doMap = (room: Room) => {
      if (!mapped.has(room.name)) {
        mapped.add(room.name);
        results.push(...mapper(room));
      }
    };

    // Map each owned room
    for (const room of this.MyRooms) {
      doMap(room);

      // And each workable claimed room associated with this owned room
      for (const claimedRoom of room.WorkableClaimedRooms) {
        const claimed = Game.rooms[claimedRoom.name];
        if (!claimed) continue;
        doMap(claimed);
      }
    }

    return results;
  }

  // Collections assigned on earlier ticks still hold their capacity this tick.
  private ReserveAssignedCollections(): void {
    for (const [creep, task] of this.AssignedTasksWithCreep(Transfer)) {
      const target = task.target;
      if (task.hasTake && target !== null)
        this.Logistics.Reserve(target.pos.roomName, task.targetId, creep.store.getFreeCapacity() ?? 0);
    }
  }

  CleanupStaleFlags(): void {
    for (const name in Memory.flags)
      if (!(name in Game.flags)) {
        this.log.info('Cleaning up memory for a removed flag.', { flagName: name });
        delete Memory.flags[name];
      }
  }

  OnRoomSuccessfullyClaimed(newRoom: Room) {
    this.log.crit('Successfully claimed a room.', { '<room>': newRoom });
  }

  WatchedMarketOrders() {
    for (const watchedOrder of this.Trading.GetWatchedOrders())
      this.log.report('Details of Watched Order', { watchedOrder });
  }

  ClearStructureDependentData(): void {
    this.Rooms.forEach(r => r.ClearStructureDependentData());
  }

  private claimedNearbyTick = -1;
  private claimedNearby = new Set<string>();
  get AllClaimedNearby(): Set<string> {
    if (this.claimedNearbyTick !== Game.time) {
      this.claimedNearbyTick = Game.time;
      this.claimedNearby = new Set<string>();
      for (const room of this.MyRooms)
        for (const claimedRoom of room.ClaimedNearby) this.claimedNearby.add(claimedRoom);
    }
    return this.claimedNearby;
  }

  *AssignedTasks<Task extends CreepTask = CreepTask>(
    taskClass?: TaskClass<Task>,
    excluding?: Creep,
  ): IterableIterator<Task> {
    yield* TasksOfEntities<Creep, CreepTask, Task>(this.MyCreeps, taskClass, excluding);
  }

  *AssignedTasksWithCreep<Task extends CreepTask = CreepTask>(
    taskClass?: TaskClass<Task>,
    excluding?: Creep,
  ): IterableIterator<[Creep, Task]> {
    yield* AssignedTasksWithEntity<Creep, CreepTask, Task>(this.MyCreeps, taskClass, excluding);
  }

  private claimFlagsTick = -1;
  private claimFlags: Flag[] = [];
  private claimFlagRooms = new Set<string>();
  private RefreshClaimFlags(): void {
    if (this.claimFlagsTick === Game.time) return;
    this.claimFlagsTick = Game.time;
    this.claimFlags = Object.values(Game.flags).filter(flag => flag.name.startsWith('Claim'));
    this.claimFlagRooms = new Set(this.claimFlags.map(flag => flag.pos.roomName));
  }

  Storage(room: Room, excludeGivenRoom = false): (ResourceContainer | null)[] {
    const mapper = (r: Room | Room['name']) => (r instanceof Room ? r.UsableStorage : null);
    const mapping = room.MapWithRoomsInClaimedArea(mapper, !excludeGivenRoom).map(r => r[1]);
    return flatten(mapping);
  }

  GetClaimFlags(): Flag[] {
    this.RefreshClaimFlags();
    return this.claimFlags;
  }

  HasClaimFlagInRoom(roomName: string): boolean {
    this.RefreshClaimFlags();
    return this.claimFlagRooms.has(roomName);
  }

  StakeClaimOnRoom(claimer: Creep): void {
    if (claimer.AssignedRoom.ClaimedNearby.includes(claimer.room.name)) return;

    if (this.AllClaimedNearby.has(claimer.room.name)) {
      this.log.info('Room is already claimed elsewhere.', { '<creep>': claimer, targetRoom: claimer.room.name });
      return;
    }

    if (!claimer.room.controller) {
      this.log.warn('Room has no controller, skipping claim.', { '<creep>': claimer, targetRoom: claimer.room.name });
      return;
    }

    if (claimer.room.controller?.safeMode !== undefined) {
      this.log.warn('Room in safe mode, skipping claim.', { '<creep>': claimer, targetRoom: claimer.room.name });
      return;
    }

    this.log.info('Staking claim on room.', { '<creep>': claimer, targetRoom: claimer.room.name });
    claimer.AssignedRoom.ClaimedNearby.push(claimer.room.name);
    this.claimedNearbyTick = -1;
  }

  TryGeneratingPixel(): void {
    if (typeof Game.cpu.generatePixel !== 'function') return;

    if (Game.cpu.bucket >= PIXEL_CPU_COST) {
      const res = Game.cpu.generatePixel();
      if (res === OK) this.log.info('Generated a pixel.');
    }
  }

  Restart(): void {
    this.log.crit('Colony.Restart() Invoked...');
    if (Game.cpu.halt === undefined) this.log.crit('Game.cpu.halt() is undefined; isolated VM mode is required.');
    else Game.cpu.halt();
  }

  DisplayCurrentStats(): void {
    if (this.IsSimulation) return;
    this.stats = GetColonyStats(this); // Force a stat refresh
    this.log.report('Current colony stats.', { stats: this.stats });
  }

  UnassignAllTasks(): void {
    for (const name of Object.keys(Memory.creeps)) {
      this.log.warn('Clearing creep task memory.', { creep: name, currentTask: Memory.creeps[name].currentTask });
      Memory.creeps[name].currentTask = null;
    }
  }

  get stats(): ColonyStats | undefined {
    if (this.IsSimulation) return Memory.stats;
    return (Memory.stats ??= GetColonyStats(this));
  }

  set stats(value: ColonyStats | undefined) {
    if (value === undefined) delete Memory.stats;
    else Memory.stats = value;
  }

  ColonyStateReport(): void {
    let msg = `Tick ${Game.time} ::: COLONY REPORT for ${this.username ?? 'unknown'} ::: ${this.MyRooms.size} Owned Rooms, ${this.MyCreeps.size} Creeps\n`;

    // Include memory usage info
    if (Game.cpu.getHeapStatistics !== undefined) {
      const mem = Game.cpu.getHeapStatistics();
      msg += `\tMem (Phy / Avail): ${FmtRatios(mem.total_physical_size, mem.total_available_size, true, [], 2, 'MiB', 1000000)}, `;
      msg += `Heap (Used / Limit): ${FmtRatios(mem.total_heap_size + mem.externally_allocated_size, mem.heap_size_limit, true, [], 2, 'MiB', 1000000)}\n`;
    }

    for (const myRoom of this.MyRooms) msg = msg.concat(`    ${myRoom.RoomStateReport()}\n`);

    // Print
    this.log.report('Colony state report.', { report: msg });
  }
}
