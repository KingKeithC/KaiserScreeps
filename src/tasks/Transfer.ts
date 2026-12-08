import type { Colony } from 'Colony';
import { RegisterTask } from 'tasks/types';
import { ResourceContainerUsedRatio } from 'utils/Collections';
import type { ResourceContainer, RoomPositionString } from 'types/position';
import { Ledger, StoreId } from 'logistics/Ledger';
import { TargetTask } from './TargetTask';
import { WorldClosestTo } from 'utils/Position';

/** A positive quantity moves resources from the creep into the target; a negative one moves them out. */
export type TransferEntry = [resourceType: ResourceConstant, quantity: number];

interface TransferLeg {
  resourceType: ResourceConstant;
  quantity: number;
  moved: number;
}

type TransferArg = RoomPosition | RoomPositionString | TransferEntry;

declare const global: { Colony: Colony };

// Caps each leg; finite so it survives Memory serialization.
export const MAX_TRANSFER_QUANTITY = 10_000;
const DEFAULT_ENTRIES: TransferEntry[] = [[RESOURCE_ENERGY, MAX_TRANSFER_QUANTITY]];

type Candidate = ResourceContainer | null | undefined;

/**
 * Constraints for searching for a transfer Task.
 */
export interface TransferConstraints {
  /**
   * Candidates to consider depositing resources into.
   *
   * If a candidate is null or undefined, it will be ignored.
   */
  supplyCandidates?: Candidate[];

  /**
   * Candidates to consider collecting resources from.
   *
   * If a candidate is null or undefined, it will be ignored.
   */
  collectCandidates?: Candidate[];

  /**
   * List of resources to consider for transfer. Defaults to energy.
   */
  resourceTypes?: ResourceConstant[];

  /**
   * Minimum amount of the resource that must be transferrable for the task to be considered.
   */
  minTransferrableAmount?: number;

  /**
   * Amount to leave behind in each collect candidate, or a function giving it per candidate. Defaults to 0.
   */
  retainAmount?: number | ((candidate: ResourceContainer) => number);

  /**
   * Rooms that are allowed for the transfer operation. If not specified, all rooms are allowed.
   */
  allowedRooms?: Room['name'][];

  /**
   * Structure types to exclude from consideration as transfer candidates.
   */
  excludeStructureTypes?: StructureConstant[];
}

export type TransferOptions = Omit<TransferConstraints, 'collectCandidates' | 'supplyCandidates'>;

/* ------------- Helpers ------------- */

function canReceive(target: ResourceContainer): boolean {
  return !(target instanceof Resource || target instanceof Ruin || target instanceof Tombstone);
}

function storedOf(target: ResourceContainer, resourceType: ResourceConstant): number {
  if (target instanceof Resource) return target.amount;
  return target.store.getUsedCapacity(resourceType) ?? 0;
}

function freeOf(target: ResourceContainer, resourceType: ResourceConstant): number {
  if (target instanceof Resource) return 0;
  return target.store.getFreeCapacity(resourceType) ?? 0;
}

function leadingPosition(args: TransferArg[]): RoomPosition | RoomPositionString | undefined {
  const [first] = args;
  return typeof first === 'string' || first instanceof RoomPosition ? first : undefined;
}

function trailingEntries(args: TransferArg[]): TransferEntry[] {
  return (leadingPosition(args) === undefined ? args : args.slice(1)) as TransferEntry[];
}

// Rooms in search order: where the creep stands, its assigned room, then every other owned room.
function roomSearchOrder(creep: Creep): Room['name'][] {
  const names = [creep.room.name, creep.AssignedRoom.name, ...Array.from(creep.colony.MyRooms, r => r.name)];
  return Array.from(new Set(names));
}

function groupByRoom(creep: Creep, candidates: ResourceContainer[]): ResourceContainer[][] {
  const groups = new Map<Room['name'], ResourceContainer[]>();
  for (const name of roomSearchOrder(creep)) groups.set(name, []);
  for (const candidate of candidates) {
    const group = groups.get(candidate.pos.roomName);
    if (group) group.push(candidate);
    else groups.set(candidate.pos.roomName, [candidate]);
  }
  return Array.from(groups.values()).filter(group => group.length > 0);
}

// Entries taking what the creep can carry out of the target, net of prior reservations and intents.
function planCollection(
  creep: Creep,
  target: ResourceContainer,
  resourceTypes: ResourceConstant[],
  minAmount: number,
  retain: number,
): TransferEntry[] {
  const logistics = creep.colony.Logistics;
  const room = target.pos.roomName;
  const entries: TransferEntry[] = [];
  let free = creep.FreeCapacity();
  for (const resourceType of resourceTypes) {
    if (target instanceof Resource && target.resourceType !== resourceType) continue;
    const available =
      storedOf(target, resourceType) -
      retain -
      logistics.ledger.Outflow(room, target.id, resourceType) -
      logistics.ReservedCapacity(room, target.id);
    const amount = Math.min(available, creep.FreeCapacity(resourceType), free);
    if (amount < minAmount) continue;
    entries.push([resourceType, -amount]);
    free -= amount;
  }
  return entries;
}

// Entries giving the target what the creep carries and the target has room for.
function planSupply(
  creep: Creep,
  target: ResourceContainer,
  resourceTypes: ResourceConstant[],
  minAmount: number,
): TransferEntry[] {
  const ledger = creep.colony.Logistics.ledger;
  const entries: TransferEntry[] = [];
  let planned = 0;
  for (const resourceType of resourceTypes) {
    const space = freeOf(target, resourceType) - ledger.Inflow(target.pos.roomName, target.id) - planned;
    const amount = Math.min(creep.UsedCapacity(resourceType), space);
    if (amount < minAmount) continue;
    entries.push([resourceType, MAX_TRANSFER_QUANTITY]);
    planned += amount;
  }
  return entries;
}

function makeLeg(target: ResourceContainer, [resourceType, quantity]: TransferEntry): TransferLeg {
  if (Number.isNaN(quantity)) throw new Error(`Transfer of ${resourceType} needs a numeric quantity.`);
  if (quantity > 0 && !canReceive(target)) throw new Error(`Cannot transfer ${resourceType} into ${target}.`);
  const magnitude = Math.min(Math.abs(quantity), MAX_TRANSFER_QUANTITY);
  return { resourceType, quantity: Math.sign(quantity) * magnitude, moved: 0 };
}

// Units this leg can still move this tick; 0 when it is finished or blocked by intents already registered.
function plannedAmount(leg: TransferLeg, creep: Creep, target: ResourceContainer, ledger: Ledger): number {
  const remaining = Math.abs(leg.quantity) - leg.moved;
  if (remaining <= 0) return 0;

  const giving = leg.quantity > 0;
  const available = giving
    ? creep.UsedCapacity(leg.resourceType)
    : storedOf(target, leg.resourceType) - ledger.Outflow(target.pos.roomName, target.id, leg.resourceType);
  const space = giving
    ? freeOf(target, leg.resourceType) - ledger.Inflow(target.pos.roomName, target.id)
    : creep.FreeCapacity(leg.resourceType);
  const amount = Math.max(0, Math.min(available, space));

  // Piles cannot be partially picked up, so the quantity only decides whether the leg is still active.
  if (!giving && target instanceof Resource) return amount;
  return Math.min(remaining, amount);
}

// Taking from a creep spends that creep's transfer slot, not ours.
function actorIdOf(creep: Creep, target: ResourceContainer, leg: TransferLeg): StoreId {
  return (leg.quantity < 0 && target instanceof Creep ? target : creep).id;
}

function performIntent(creep: Creep, target: ResourceContainer, leg: TransferLeg, amount: number): ScreepsReturnCode {
  if (leg.quantity > 0) return creep.transfer(target as Structure | Creep, leg.resourceType, amount);
  if (target instanceof Creep) return target.transfer(creep, leg.resourceType, amount);
  if (target instanceof Resource) return creep.pickup(target);
  return creep.withdraw(target as Structure | Ruin | Tombstone, leg.resourceType, amount);
}

export class Transfer extends TargetTask<ResourceContainer> {
  static readonly action = '🔁' as const;

  static {
    RegisterTask(this);
  }

  protected static override readonly minRangeToAct = 1;

  public readonly legs: TransferLeg[];

  public constructor(target: ResourceContainer, ...transfers: TransferEntry[]);
  public constructor(
    target: ResourceContainer,
    position: RoomPosition | RoomPositionString,
    ...transfers: TransferEntry[]
  );
  public constructor(target: ResourceContainer, ...args: TransferArg[]) {
    super(target, 1, leadingPosition(args));
    const entries = trailingEntries(args);
    this.legs = (entries.length > 0 ? entries : DEFAULT_ENTRIES).map(entry => makeLeg(target, entry));

    // Reserve now so later searches this tick see the capacity as taken.
    const taking = this.legs.reduce((sum, leg) => (leg.quantity < 0 ? sum - leg.quantity : sum), 0);
    if (taking > 0) global.Colony.Logistics.Reserve(target.pos.roomName, target.id, taking);
  }

  /**
   *
   * Find the best storage to deposit resources into, prioritizing the assigned room's storage first.
   *
   * @param creep The creep that will deposit resources into storage.
   * @returns A Transfer task for depositing resources into storage, or null if no suitable storage is found.
   */
  public static ToStorage(
    creep: Creep,
    resourceTypes = Object.keys(creep.store) as ResourceConstant[],
    retainAmount: TransferOptions['retainAmount'] = creep.AssignedRoom.StorageWartimeEnergyBuffer,
    options: TransferOptions = {},
  ): Transfer | null {
    const supplyCandidates: StructureStorage[] = [];

    // If the assigned room has storage, try to transfer there first.
    if (creep.AssignedRoom.storage && creep.AssignedRoom.storage.store.getFreeCapacity() > 0)
      supplyCandidates.push(creep.AssignedRoom.storage);

    // Add all other storages from owned rooms
    for (const room of creep.colony.MyRooms) {
      if (!room.storage) continue;
      if (room === creep.AssignedRoom) continue;
      if (room.storage.store.getFreeCapacity() === 0) continue;
      supplyCandidates.push(room.storage);
    }

    return Transfer.Find(creep, { ...options, supplyCandidates, resourceTypes, retainAmount });
  }

  /** Structures to supply, in priority order. */
  // prettier-ignore
  static readonly SupplyPriorities: ((s: ResourceContainer) => boolean)[] = [
    s => s instanceof StructureExtension || s instanceof StructureSpawn,
    s => s instanceof StructureTower,
    () => true,
  ];

  /** Structures to collect from, in priority order. */
  // prettier-ignore
  static readonly CollectPriorities: ((s: ResourceContainer) => boolean)[] = [
    s => s instanceof Resource,
    s => s instanceof Tombstone,
    s => s instanceof Ruin,
    s => s instanceof StructureContainer,
    s => s instanceof StructureStorage,
    () => true,
  ];

  /**
   *
   * Alias to invoke Find for just collection candidates.
   *
   * Collects Energy from the Workable Area of the assigned room if no specific candidates are provided.
   *
   * @param collector The creep that will perform the collection.
   * @param options Additional constraints to apply when finding a transfer target.
   * @returns A Transfer task if a suitable target is found, otherwise null.
   */
  public static Gather(
    collector: Creep,
    candidates: Candidate[] = [],
    includeStorage = true,
    options: TransferOptions = {},
  ): Transfer | null {
    options.allowedRooms ??= collector.colony.FlatMapOverWorkableRooms(room => [room.name]);
    if (!includeStorage) options.excludeStructureTypes ??= [STRUCTURE_STORAGE];

    if (candidates.length === 0) {
      // Populate default candidates from the workable area
      for (const [source, _s] of collector.colony.Logistics.Sources(
        options.allowedRooms,
        (options.resourceTypes ??= RESOURCES_ALL),
      ))
        candidates.push(source);

      // Also include storage structures from the assigned room if allowed
      if (includeStorage) candidates.push(...collector.colony.Storage(collector.AssignedRoom));
    }

    if (candidates.length === 0) {
      collector.log.warn('No collection candidates found for Gather task.', { transferOptions: options });
      return null;
    }

    return Transfer.Find(collector, { ...options, collectCandidates: candidates });
  }

  /**
   *
   * Alias to invoke Find for just supply candidates.
   *
   * @param supplier The creep that will perform the supply.
   * @param candidates The structures to supply.
   * @param options Additional constraints to apply when finding a transfer target.
   * @returns A Transfer task if a suitable target is found, otherwise null.
   */
  public static Supply(supplier: Creep, candidates: Candidate[], options: TransferOptions = {}): Transfer | null {
    return Transfer.Find(supplier, { ...options, supplyCandidates: candidates });
  }

  /**
   *
   * Alias to supply energy to all spawns and extensions in the assigned room.
   *
   * @param supplier The creep that will supply energy to the spawns and extensions.
   * @param options Additional constraints to apply when finding a transfer target.
   * @returns A Transfer task if a suitable target is found, otherwise null.
   */
  public static SupplySpawns(supplier: Creep, options: TransferOptions = {}): Transfer | null {
    options.minTransferrableAmount = 1;
    options.retainAmount = 0;
    return Transfer.Supply(supplier, supplier.AssignedRoom.SpawnsOrExtensions, options);
  }

  /**
   *
   * Collects energy from the colony's storage in the assigned room,
   * or any other storage structures if the one in the assigned room is not sufficient.
   *
   * @param creep The creep that will collect resources from storage.
   * @returns A Transfer task if a suitable storage target is found, otherwise null.
   */
  public static RetrieveEnergyFromStorage(creep: Creep, respectBuffer = true) {
    return this.Gather(creep, creep.colony.Storage(creep.AssignedRoom), true, {
      resourceTypes: [RESOURCE_ENERGY],
      retainAmount: respectBuffer ? creep.AssignedRoom.StorageWartimeEnergyBuffer : 0,
    });
  }

  /**
   * Finds the best transfer task based on the given constraints and search area.
   *
   * @param creep The creep that will perform the transfer.
   * @param constraints The constraints to apply when finding a transfer target.
   * @param searchArea The rooms to search for transfer candidates.
   * @param defaultRetainAmount The default amount of resources to retain.
   * @param defaultMinTransferrableAmount The default minimum amount of resources that can be transferred.
   * @param defaultTargetCandidates The default function to get target candidates in a room.
   * @param defaultResourceTypes The default resource types to consider.
   * @param defaultCollectPriorities The default collection priorities.
   * @param defaultSupplyPriorities The default supply priorities.
   * @returns A Transfer task if a suitable target is found, otherwise null.
   *
   */
  public static Find(
    creep: Creep,
    constraints: TransferConstraints = {},
    searchArea = [creep.room, creep.AssignedRoom, ...creep.colony.MyRooms],
    defaultRetainAmount = 0,
    defaultMinTransferrableAmount = 50,
    defaultResourceTypes = RESOURCES_ALL,
    defaultCollectPriorities = Transfer.CollectPriorities,
    defaultSupplyPriorities = Transfer.SupplyPriorities,
  ): Transfer | null {
    // Get direction of transfer
    const isCollecting = constraints.collectCandidates !== undefined;
    const priorities = isCollecting ? defaultCollectPriorities : defaultSupplyPriorities;

    // If collecting, the creep must have free capacity
    if (isCollecting && creep.IsFull) return null;

    // if supplying, it must have resources to transfer.
    if (!isCollecting && creep.IsEmpty) return null;

    const {
      allowedRooms,
      resourceTypes = defaultResourceTypes,
      minTransferrableAmount = defaultMinTransferrableAmount,
      retainAmount = defaultRetainAmount,
    } = constraints;

    // Filter the search area to only include allowed rooms if specified.
    if (!allowedRooms || allowedRooms.length === 0)
      searchArea = searchArea.filter(room => !allowedRooms || allowedRooms.includes(room.name));

    // If no rooms remain in the search area after filtering, no transfer can occur.
    if (searchArea.length === 0) {
      creep.log.warn(`No rooms available in search area after filtering by allowedRooms.`);
      return null;
    }

    // If the minimum transferrable amount is zero or negative, no transfer can occur.
    if (minTransferrableAmount === 0) return null;
    else if (minTransferrableAmount < 0) {
      creep.log.warn(`Invalid minTransferrableAmount, should be > 0: ${minTransferrableAmount}`);
      return null;
    }

    // Get the initial set of target candidates
    const candidates: (ResourceContainer | null | undefined)[] | undefined =
      constraints.collectCandidates ?? constraints.supplyCandidates;
    if (!candidates || candidates.length === 0) {
      creep.log.warn(`No target candidates specified.`, { transferOptions: constraints });
      return null;
    }

    // Filter out invalid candidates based on whether the creep is
    // collecting or supplying and room restrictions.
    const validCandidates = candidates.filter(
      (c): c is ResourceContainer =>
        !!c && (isCollecting || canReceive(c)) && (allowedRooms === undefined || allowedRooms.includes(c.pos.roomName)),
    );

    if (validCandidates.length === 0) return null;

    // Keep track of which targets have already been supplied to avoid over-assigning tasks.
    const supplied = new Set<string>();
    if (!isCollecting) for (const task of creep.colony.AssignedTasks(Transfer, creep)) supplied.add(task.targetId);

    // Iterate over each room's candidates and attempt to plan a transfer for the highest priority valid target.
    for (const roomCandidates of groupByRoom(creep, validCandidates)) {
      if (roomCandidates.length === 0) continue;
      const plans = new Map<ResourceContainer, TransferEntry[]>();
      for (const priorityCandidateFilter of priorities) {
        const priorityRoomCandidates = roomCandidates.filter(priorityCandidateFilter);
        if (priorityRoomCandidates.length === 0) continue;
        for (const candidate of priorityRoomCandidates) {
          const retain = typeof retainAmount === 'function' ? retainAmount(candidate) : retainAmount;
          const planned = isCollecting
            ? planCollection(creep, candidate, resourceTypes, minTransferrableAmount, retain)
            : planSupply(creep, candidate, resourceTypes, minTransferrableAmount);
          if (planned.length > 0) plans.set(candidate, planned);
        }

        let plan;
        const nearest = WorldClosestTo(creep.pos, Array.from(plans.keys()));
        if (nearest && (plan = plans.get(nearest))) return new Transfer(nearest, ...plan);
      }
    }
    return null;
  }

  /** Whether any leg takes resources out of the target, which counts as collection for reservations. */
  public get hasTake(): boolean {
    return this.legs.some(leg => leg.quantity < 0);
  }

  private nextMove(creep: Creep, target: ResourceContainer): { leg: TransferLeg; amount: number } | undefined {
    const ledger = creep.colony.Logistics.ledger;
    for (const leg of this.legs) {
      const amount = plannedAmount(leg, creep, target, ledger);
      if (amount > 0) return { leg, amount };
    }
    return undefined;
  }

  protected isIntentBlocked(creep: Creep, target: ResourceContainer): boolean {
    const next = this.nextMove(creep, target);
    if (!next) return true;
    return creep.colony.Logistics.ledger.HasActed(creep.pos.roomName, actorIdOf(creep, target, next.leg));
  }

  protected registerIntent(creep: Creep, target: ResourceContainer): ScreepsReturnCode {
    const next = this.nextMove(creep, target);
    if (!next) return ERR_NOT_ENOUGH_RESOURCES; // Only reachable if the plan changed since isIntentBlocked.

    const result = performIntent(creep, target, next.leg, next.amount);
    if (result === ERR_FULL || result === ERR_NOT_ENOUGH_RESOURCES) {
      // The snapshot disagreed with the engine: drop this leg and report a no-op rather than retry.
      next.leg.moved = Math.abs(next.leg.quantity);
      return ERR_NOT_ENOUGH_RESOURCES;
    }
    if (result === OK) {
      next.leg.moved += next.amount;
      const giving = next.leg.quantity > 0;
      const sourceId: StoreId = giving ? creep.id : target.id;
      const destId: StoreId = giving ? target.id : creep.id;
      creep.colony.Logistics.ledger.RecordIntent(
        creep.pos.roomName,
        actorIdOf(creep, target, next.leg),
        sourceId,
        destId,
        next.leg.resourceType,
        next.amount,
      );
    }
    return result;
  }

  public isCreepAbleToContinue(): boolean {
    return this.legs.some(leg => Math.abs(leg.quantity) > leg.moved);
  }

  public isCompleteWhenTargetValid(creep: Creep, target: ResourceContainer): boolean {
    return this.nextMove(creep, target) === undefined;
  }

  public extraToString(target: ResourceContainer): string {
    const legs = this.legs.map(leg => `${leg.resourceType} ${leg.moved}/${leg.quantity}`);
    return `${legs.join(', ')}, %${ResourceContainerUsedRatio(target)} stored`;
  }
}
