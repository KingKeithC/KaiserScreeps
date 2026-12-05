import { RegisterTask } from 'tasks/types';
import { ResourceContainerUsedRatio, RoomPositionString } from 'utils/Collections';
import { Ledger, StoreId } from 'logistics/Ledger';
import { ResourceContainer } from 'utils/RoomUtils';
import { TargetTask } from './TargetTask';

/** A positive quantity moves resources from the creep into the target; a negative one moves them out. */
export type TransferEntry = [resourceType: ResourceConstant, quantity: number];

interface TransferLeg {
  resourceType: ResourceConstant;
  quantity: number;
  moved: number;
}

type TransferArg = RoomPosition | RoomPositionString | TransferEntry;

// Caps each leg; finite so it survives Memory serialization.
export const MAX_TRANSFER_QUANTITY = 10_000;
const DEFAULT_ENTRIES: TransferEntry[] = [[RESOURCE_ENERGY, MAX_TRANSFER_QUANTITY]];

/**
 * Constraints for searching for a transfer Task.
 */
export interface TransferConstraints {
  /**
   * Candidates to consider depositing resources into.
   *
   * If a candidate is null or undefined, it will be ignored.
   */
  supplyCandidates?: (ResourceContainer | null | undefined)[];

  /**
   * Candidates to consider collecting resources from.
   *
   * If a candidate is null or undefined, it will be ignored.
   */
  collectCandidates?: (ResourceContainer | null | undefined)[];

  /**
   * List of resources to consider for transfer. Defaults to energy.
   */
  resourceTypes?: ResourceConstant[];

  /**
   * Minimum amount of the resource that must be transferrable for the task to be considered.
   */
  minTransferrableAmount?: number;

  /**
   * Rooms that are allowed for the transfer operation. If not specified, all rooms are allowed.
   */
  allowedRooms?: Room['name'][];
}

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
  }

  public static FromStorage(
    roomOrCreep: Room | Creep,
    minimumStorageThreshold?: number,
    resourceType: ResourceConstant = RESOURCE_ENERGY,
  ): Transfer | null {
    const room = roomOrCreep instanceof Room ? roomOrCreep : roomOrCreep.AssignedRoom;
    minimumStorageThreshold ??= room.StorageWartimeEnergyBuffer;
    const storage = room.storage;
    if (storage === undefined) return null;
    const neededAmount = roomOrCreep instanceof Creep ? roomOrCreep.FreeCapacity(resourceType) : MAX_TRANSFER_QUANTITY;
    if (neededAmount <= 0) return null;
    const storedAmount = storage.store.getUsedCapacity(resourceType) ?? 0;
    const availableAmount = storedAmount - minimumStorageThreshold;
    if (!availableAmount) return null;
    const transferAmount = Math.min(availableAmount, neededAmount);
    if (transferAmount > 0) return new Transfer(storage, [resourceType, -transferAmount]);
    return null;
  }

  /** Deposit all carried resources into storage. */
  public static stash(creep: Creep, storage = creep.AssignedRoom.storage): Transfer | null {
    if (!storage || storage.store.getFreeCapacity() === 0) return null;
    const legs: TransferEntry[] = [];
    for (const resourceType in creep.store) {
      const stored = creep.UsedCapacity(resourceType as ResourceConstant);
      if (stored > 0) legs.push([resourceType as ResourceConstant, MAX_TRANSFER_QUANTITY]);
    }
    if (legs.length > 0) return new Transfer(storage, ...legs);
    return null;
  }

  /** Structures to supply, in priority order. */
  // prettier-ignore
  static readonly SupplyPriorities: ((s: ResourceContainer) => boolean)[] = [
    s => s instanceof StructureExtension,
    s => s instanceof StructureSpawn,
    s => s instanceof StructureTower,
    () => true,
  ];

  /** Collect from the nearest of `constraints.collectCandidates` that holds any of the requested resources. */
  public static Collect(collector: Creep, constraints: TransferConstraints = {}): Transfer | null {
    if (collector.FreeCapacity() <= 0) return null;

    const { resourceTypes = [RESOURCE_ENERGY], minTransferrableAmount = 1, allowedRooms } = constraints;
    const logistics = collector.colony.Logistics;
    const takeableFrom = (candidate: ResourceContainer): ResourceConstant[] =>
      resourceTypes.filter(resourceType => {
        if (collector.FreeCapacity(resourceType) <= 0) return false;
        if (candidate instanceof Resource && candidate.resourceType !== resourceType) return false;
        const available =
          storedOf(candidate, resourceType) -
          logistics.ledger.Outflow(candidate.pos.roomName, candidate.id, resourceType) -
          logistics.ReservedCapacity(candidate.pos.roomName, candidate.id);
        return available >= minTransferrableAmount;
      });

    const viable = (constraints.collectCandidates ?? []).filter(
      (candidate): candidate is ResourceContainer =>
        !!candidate &&
        (allowedRooms === undefined || allowedRooms.includes(candidate.pos.roomName)) &&
        takeableFrom(candidate).length > 0,
    );
    const source = collector.FindNearest(viable);
    if (!source) return null;

    // Computed before reserving, which would otherwise count against this collection.
    const entries = takeableFrom(source).map((resourceType): TransferEntry => [resourceType, -MAX_TRANSFER_QUANTITY]);
    logistics.Reserve(source.pos.roomName, source.id, collector.FreeCapacity());
    return new Transfer(source, ...entries);
  }

  /**
   * Find the best Transfer task given the constraints.
   *
   * With `collectCandidates`, collects from the nearest of them. Otherwise supplies the first of
   * `supplyCandidates` (or the assigned room's spawns, extensions, towers, containers and storage) that
   * has room, in order of priority: extensions, spawns, towers, anything else.
   */
  public static Find(supplier: Creep, constraints: TransferConstraints = {}): Transfer | null {
    if (constraints.collectCandidates) return Transfer.Collect(supplier, constraints);

    const room = supplier.AssignedRoom;
    const { resourceTypes = [RESOURCE_ENERGY], minTransferrableAmount = 1, allowedRooms } = constraints;
    const candidates = (
      constraints.supplyCandidates ?? [...room.SpawnsOrExtensions, ...room.Towers, ...room.Containers, room.storage]
    ).filter(
      (c): c is ResourceContainer =>
        !!c && canReceive(c) && (allowedRooms === undefined || allowedRooms.includes(c.pos.roomName)),
    );

    const ledger = supplier.colony.Logistics.ledger;
    const suppliersByTarget = new Map<string, number>();
    for (const task of [...room.AssignedTasks(Transfer, supplier)]) {
      suppliersByTarget.set(task.targetId, (suppliersByTarget.get(task.targetId) ?? 0) + 1);
    }

    for (const resourceType of resourceTypes) {
      if (supplier.UsedCapacity(resourceType) <= 0) continue;
      for (const matcher of Transfer.SupplyPriorities) {
        const group = candidates.filter(
          c =>
            matcher(c) &&
            freeOf(c, resourceType) - ledger.Inflow(c.pos.roomName, c.id) >= minTransferrableAmount &&
            (suppliersByTarget.get(c.id) ?? 0) === 0,
        );
        const target = supplier.FindNearest(group);
        if (target) return new Transfer(target, [resourceType, MAX_TRANSFER_QUANTITY]);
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
