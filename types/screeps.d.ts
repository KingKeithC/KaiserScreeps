import type { CreepTask } from '../src/tasks/types';
import type { ColonyStats } from '../src/Stats';
import type { RoomPositionString, SerializedMovePath, MoveMode } from '../src/utils/Position';
import type { DepositInfo, HostileInfo, MineralInfo, MiningPosition } from '../src/utils/RoomUtils';

declare global {
  interface CreepMemory {
    role?: string;
    room?: string;
    currentTask?: CreepTask | null;
    stuckTicks?: number;
    lastPos?: RoomPositionString;
    lastRoom?: string | null;
    moveMode?: MoveMode;
    movePath?: SerializedMovePath;
    successfulAvoidMoves?: number;
    spawning?: boolean;
    lifetimeIdle?: number;
    lifetimeStuck?: number;
    intendedToMove?: boolean;
    enableSwitchMoveMode?: boolean;
    ownedRoomPathCost?: number;
    allyRoomPathCost?: number;
    rivalRoomPathCost?: number;
    neutralRoomPathCost?: number;
    highwayRoomPathCost?: number;
    neverSeenRoomPathCost?: number;
    invaderRoomPathCost?: number;
    claimedRoomPathCost?: number;
    _move?: { dest: { x: number; y: number; room: string }; time: number; path: string; room: string };
  }

  interface FlagMemory {
    attackIndex?: number;
    attackType?: 'Rally' | 'NearestStructure' | 'Creeps';
    done?: boolean;
  }

  interface Memory {
    profiler: object;
    rooms: Record<Room['name'], RoomMemory>;
    flags: Record<Flag['name'], FlagMemory>;
    creeps: Record<Creep['name'], CreepMemory>;
    terminals: Record<Id<StructureTerminal>, TerminalMemory>;
    globalEnableProfiling?: boolean;
    globalEnableErrorMapper?: boolean;
    globalEnablePathVisuals?: boolean;
    clearTasksOnReset?: boolean;
    scoutInterval?: number;
    username?: string;
    colonyStateReportFrequency?: number;
    stats?: ColonyStats;
    logLevelName?: string;
    logFormat?: string;
    cpuSkipRatio?: number;
    minCpuBucket?: number;
    tradeEnabled?: boolean;
    profitableAbovePPU?: number;
    profitableAboveUnits?: number;
    lowCostFullfill?: number;
    tradeLockoutDuration?: number;
    enableStructuredLogs?: boolean;
    allies?: string[];
    rivals?: string[];
    maxStuckTicks?: number;
    maxAvoidTicks?: number;
  }

  interface RoomMemory {
    lastVisited?: number;
    hasController?: boolean;
    numberOfSources?: number;
    status?: RoomStatus;
    describeExits?: Partial<Record<ExitKey, string>> | null;
    owner?: string;
    reservation?: ReservationDefinition;
    mineral?: MineralInfo;
    deposit?: DepositInfo;
    hostiles?: HostileInfo[];
    scoutedFromOutpost?: string;
    distFromOutpost?: number;
    lastSpawnTick?: Record<string, number>;
    roleLimits?: Record<string, number>;
    enableVisuals?: boolean;
    enableRepairOverlay?: boolean;
    foreverRepair?: boolean;
    attackHostiles?: boolean;
    disableWarriors?: boolean;
    disableTowers?: boolean;
    disableTowerAttacks?: boolean;
    towerAttackRange?: number;
    towerAttackRangeTiles?: number;
    eventCounts?: { [key: string]: number };
    eventAmounts?: { [key: string]: number };
    towerCriticalSupplyRatio?: number;
    hostileNotificationThreshold?: number;
    claimedNearby?: string[];
    mines?: MiningPosition[];
    storageWartimeEnergyBuffer?: number;
    linkGroups?: { [key: string]: Id<StructureLink>[] };
    enableCostMatrixOverlay?: boolean;
    pathfindingCostMatrixDate?: number;
    pathfindingCostMatrix?: number[];
    controllerSign?: string;
    storeOverUpgrade?: boolean;
    allowStorageDraw?: boolean;
    lastViewed?: number;
    minHostilesForResponse?: number;
    enablePathOverlay?: boolean;
  }

  interface TerminalMemory {
    roomName: Room['name'];
    lastInventory: StoreDefinition;
  }
}

export {};
