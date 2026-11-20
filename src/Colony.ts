import { Attacker } from 'roles/Attacker';
import { Claimer } from 'roles/Claimer';
import { Defender } from 'roles/Defender';
import { Miner } from 'roles/Miner';
import { CreepRole, CreepRoleBase } from 'roles/Role';
import { Scout } from 'roles/Scout';
import { Worker } from 'roles/Worker';
import { SourceTaker } from 'roles/SourceTaker';
import { Hauler } from 'roles/Hauler';
import { GetColonyStats, ColonyStats } from 'Stats';
import { TargetTask, TaskPrototypes, Transfer } from 'tasks';
import { CreepTask, TaskClass } from 'tasks/types';
import { LogisticsSystem } from 'logistics/LogisticsSystem';
import { TradingSystem } from 'Trading';
import { AssignedTasksWithEntity, FmtRatios, TasksOfEntities } from 'utils/Collections';
import { ErrorMapper } from 'utils/ErrorMapper';
import { Logger } from 'utils/Logger';
import { IsAHighway, RefreshRoomSnapshot } from 'utils/RoomUtils';
import { INVADER_USERNAME, RoomPathCosts } from 'Data';

declare const global: { Colony: Colony };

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

  private trading = new TradingSystem(this);

  private WrapWithProfiling(lambda: () => void): () => void {
    if (!this.GlobalEnableProfiling) return lambda;

    // eslint-disable-next-line @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-var-requires
    const profiler = require('./screeps-profiler');

    // Register Profiler only if enabled.
    /* eslint-disable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access */
    profiler.registerClass(ErrorMapper, 'ErrorMapper');
    profiler.registerClass(CreepRoleBase, 'CreepRoleBase');
    profiler.registerClass(TargetTask, 'TargetTask');
    for (const [name, roleType] of Object.entries(this.Roles)) profiler.registerClass(roleType.constructor, name);
    for (const [action, taskType] of TaskPrototypes) profiler.registerClass(taskType, action);
    profiler.registerClass(TradingSystem, 'TradingSystem');
    profiler.registerClass(Colony, 'Colony');
    profiler.enable();
    // eslint-disable-next-line @typescript-eslint/no-unsafe-return
    return () => profiler.wrap(lambda);
    /* eslint-enable @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access */
  }

  private WrapWithErrorMapper(lambda: () => void): () => void {
    if (!this.GlobalEnableErrorMapper) return lambda;
    return ErrorMapper.wrapLoop(lambda);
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
    return (Memory.globalEnableProfiling ??= true);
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
  get ColonyStateReportFrequency(): number {
    return (Memory.colonyStateReportFrequency ??= 1000);
  }
  get ScoutInterval(): number {
    return (Memory.scoutInterval ??= CREEP_LIFE_TIME * 2);
  }
  get ClearTasksOnReset(): boolean {
    return (Memory.clearTasksOnReset ??= false);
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
   * 0 means unpathable.
   *
   * @param roomOrName The room object or the name of the room for which the cost is being calculated.
   * @param ownedRoomCost Pathfinding cost for rooms owned by the player.
   * @param highwayRoomCost Pathfinding cost for highway rooms.
   * @param neverVisitedCost Pathfinding cost for rooms that have never been visited.
   * @param neutralRoomCost Pathfinding cost for neutral rooms.
   * @param allyRoomCost Pathfinding cost for rooms owned by allies.
   * @param rivalRoomCost Pathfinding cost for rooms owned by rivals.
   * @returns The calculated pathfinding cost for the specified room.
   */
  RoomCostCallback(
    roomOrName: string | Room,
    ownedRoomCost: number = RoomPathCosts.Owned,
    claimedRoomCost: number = RoomPathCosts.Claimed,
    highwayRoomCost: number = RoomPathCosts.Highway,
    neutralRoomCost: number = RoomPathCosts.Neutral,
    neverVisitedCost: number = RoomPathCosts.NeverSeen,
    allyRoomCost: number = RoomPathCosts.Ally,
    rivalRoomCost: number = RoomPathCosts.Rival,
    invaderRoomCost: number = RoomPathCosts.Invader,
  ): number {
    const roomName = typeof roomOrName === 'string' ? roomOrName : roomOrName.name;
    const visibleRoom = typeof roomOrName === 'string' ? Game.rooms[roomName] : roomOrName;

    // Handle non-visible rooms here
    if (!visibleRoom) {
      if (IsAHighway(roomName)) return highwayRoomCost;
      const mem = Memory.rooms[roomName];
      if (!mem) return neverVisitedCost;
      if (this.AllClaimedNearby.includes(roomName)) return claimedRoomCost;
      if (!mem.owner) return neutralRoomCost;
      if (this.IsAlly(mem.owner)) return allyRoomCost;
      if (this.IsRival(mem.owner)) return rivalRoomCost;
      if (mem.owner === INVADER_USERNAME) return invaderRoomCost;
      return neverVisitedCost;
    }

    // Defer to the room's own path cost calculation if it is visible.
    return visibleRoom.PathCost(
      ownedRoomCost,
      claimedRoomCost,
      highwayRoomCost,
      neutralRoomCost,
      allyRoomCost,
      rivalRoomCost,
      invaderRoomCost,
      neverVisitedCost,
    );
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

  /**
   * Like the RoomCostMatrixMapper, but generates a new cost matrix instead of modifying an existing one.
   */
  RoomCostMatrixGenerator(roomName: string, avoidCreeps = true, avoidInvisible = true): false | CostMatrix {
    const visibleRoom = Game.rooms[roomName];
    if (!visibleRoom) {
      if (avoidInvisible) return false;
      // Check for saved structre matrix in memory.
      // Since the room is invisible, we can't tell where creeps are and
      // can't respect the value of `avoidCreeps`.
      const mem = Memory.rooms[roomName];
      return mem?.pathfindingCostMatrix !== undefined
        ? PathFinder.CostMatrix.deserialize(mem.pathfindingCostMatrix)
        : new PathFinder.CostMatrix();
    }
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
      profilingEnabled: this.GlobalEnableProfiling,
      errorMapperEnabled: this.GlobalEnableErrorMapper,
    });
  }

  // This function is rarely invoked (hundreds of ticks between); when globals reset or code is uploaded.
  // What is returned from this is cached, but is subject to periodic refreshes.
  // Also if too much data is cached, it may cause GC to run more frequently.
  public GetMainLoop(): () => void {
    this.OnGlobalReset();
    return this.WrapWithProfiling(this.WrapWithErrorMapper(this.MainLoop.bind(this)));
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
    this.RefreshCaches(); // Must be called before any Creep/Room access on the colony
    this.Logistics.BeginTick(this.LogisticsScope);
    this.ReserveAssignedCollections();

    this.CleanupStaleFlags();
    this.TryGeneratingPixel();
    this.trading.OncePerTick();

    for (const role of Object.values(this.Roles)) role.StartOfTick();
    for (const creep of this.MyCreeps) creep.StartOfTick();

    // Perform Actions
    for (const room of this.MyRooms) {
      room.AcumulateEvents();
      room.CleanupDeadCreeps(); // Should be done before RunCreeps
      room.ReportHostiles();
      room.RunLinks();
      room.RunTowers();
      room.BuildRoads();
      room.RunCreeps();
      room.CheckSpawns();
      room.DrawVisuals();
      this.trading.OncePerRoom(room);
    }

    // Tick all other rooms I can see but don't own
    for (const room of this.OtherRooms) this.TickOtherVisibleRoom(room);

    // Call end of tick for bookkeeping
    for (const creep of this.MyCreeps) creep.EndOfTick();
    for (const role of Object.values(this.Roles)) role.EndOfTick();

    // Delete stale cost matrices
    for (const room of this.MyRooms) if (room.CostMatrixIsStale) room.ClearStructureDependentData();

    // Periodically print a report with the state of the colony.
    if (Game.time % this.ColonyStateReportFrequency === 0) this.ColonyStateReport();

    // Update colony stats
    if (!this.IsSimulation && Game.time % this.StatsFrequency === 0) this.stats = GetColonyStats(this);
  }

  // Owned rooms plus the claimed rooms they work; their stores are indexed each tick.
  private get LogisticsScope(): string[] {
    const scope = new Set<string>();
    for (const room of this.MyRooms) {
      scope.add(room.name);
      for (const claimedRoom of room.WorkableClaimedRooms) scope.add(claimedRoom.name);
    }
    return Array.from(scope);
  }

  FlatMapOverWorkableRooms<T>(mapper: (room: Room) => T[]): T[] {
    const results: T[] = [];
    for (const name of this.LogisticsScope) {
      const room = Game.rooms[name];
      if (room) results.push(...mapper(room));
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
    for (const watchedOrder of this.trading.GetWatchedOrders())
      this.log.report('Details of Watched Order', { watchedOrder });
  }

  RegenerateCostMatrixes(): void {
    this.MyRooms.forEach(r => {
      r.ClearStructureDependentData();
      this.log.report('Regenerated pathfinding cost matrix.', {
        '<room>': r,
        generated: r.StructuresCostMatrix !== null,
      });
    });
  }

  get AllClaimedNearby(): string[] {
    const claimedRooms = new Set<string>();
    for (const room of this.MyRooms) for (const claimedRoom of room.ClaimedNearby) claimedRooms.add(claimedRoom);
    return Array.from(claimedRooms);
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

  TickOtherVisibleRoom(room: Room): void {
    if (room.LastVisited === undefined || Game.time - room.LastVisited > this.ScoutInterval)
      RefreshRoomSnapshot(this.ScoutInterval, room);
  }

  StakeClaimOnRoom(claimer: Creep): void {
    if (claimer.AssignedRoom.ClaimedNearby.includes(claimer.room.name)) return;

    if (this.AllClaimedNearby.includes(claimer.room.name)) {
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
