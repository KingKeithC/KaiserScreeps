import { RegisterTask } from 'tasks/types';
import { DeserializeRoomPosition, Sorts } from 'utils/Collections';
import type { RoomPositionString } from 'types/position';
import { Logger } from 'utils/Logger';
import type { MiningPosition } from 'types/room';
import { PreferredPositionTask } from './PreferredPositionTask';

export class Mine extends PreferredPositionTask<Source | StructureExtractor> {
  static readonly action = '⛏️' as const;

  static {
    RegisterTask(this);
  }

  protected static override readonly minRangeToAct = 1;
  protected static override readonly requiredBodyPart = WORK;

  // Reads memory instead of resolving the role object, which is much cheaper on hot paths.
  public static isMiner(creep: Creep): boolean {
    return creep.memory.role === 'Miner';
  }

  /** A mining spot for an idle miner: an unassigned source first, otherwise any unfilled position. */
  public static forMiner(room: Room, excluding?: Creep): Mine | null {
    const available = room.AvailableMiningSources(excluding).sort(Sorts.MiningPositionPriorityAsc);
    if (available.length > 0) {
      const pos = available[0];
      return new Mine(pos.source, pos.pos, pos.priority);
    }

    const unfilled = room.UnfilledMiningPositions().sort(Sorts.MiningPositionPriorityAsc);
    if (unfilled.length > 0) {
      const pos = unfilled[0];
      return new Mine(pos.source, pos.pos, pos.priority);
    }

    return null;
  }

  /** Any unfilled mining position, for creeps with spare capacity. */
  public static anyUnfilled(room: Room, candidates = room.UnfilledMiningPositions()): Mine | null {
    return Mine.firstResolved([...candidates].sort(Sorts.MiningPositionPriorityAsc));
  }

  // Skips positions whose source no longer exists.
  private static firstResolved(positions: MiningPosition[]): Mine | null {
    for (const mp of positions) {
      const source = Game.getObjectById(mp.source);
      if (source) return new Mine(source, mp.pos, mp.priority);
    }
    return null;
  }

  public constructor(
    source: Source | StructureExtractor | Id<Source> | Id<StructureExtractor>,
    position: RoomPositionString,
    public readonly priority: MiningPosition['priority'],
  ) {
    super(source, position);
  }

  public get miningPosition(): MiningPosition {
    return { source: this.targetId as MiningPosition['source'], pos: this.targetPos, priority: this.priority };
  }

  public extraToString(source: Source | StructureExtractor): string {
    const position = this.miningPosition.pos ? ` @ ${this.miningPosition.pos}` : '';
    if (source instanceof Source) return `${position} ${((source.energy / source.energyCapacity) * 100).toFixed(2)}`;
    const mineral = source.pos.lookFor(LOOK_MINERALS)[0];
    if (!mineral) return position;
    const max = MINERAL_DENSITY[mineral.density];
    const amount = ((mineral.mineralAmount / max) * 100).toFixed(2);
    return `${position} Amount: %${amount} Density: ${mineral.density} Cooldown: ${source.cooldown}`;
  }

  // Miners harvest only from their assigned tile, so they must be on it, not just in range.
  protected override isInActionRange(creep: Creep, source: Source | StructureExtractor): boolean {
    if (Mine.isMiner(creep) && !creep.IsInAssignedMiningPosition()) return false;
    return super.isInActionRange(creep, source);
  }

  protected isIntentBlocked(creep: Creep, source: Source | StructureExtractor): boolean {
    // For energy sources, block if the creep is full or the source is empty,
    // unless the creep is a Miner.
    if (!Mine.isMiner(creep)) {
      if (creep.store.getFreeCapacity() === 0) return true;
      if (source instanceof Source) return source.energy === 0;
    }

    // Minerals work the same, without the exception for Miners.
    if (source instanceof StructureExtractor) {
      if (creep.store.getFreeCapacity() === 0) return true;
      const mineral = Mine.mineralAt(source);
      return mineral === undefined || mineral.mineralAmount === 0 || source.cooldown > 0;
    }

    return false;
  }

  protected registerIntent(creep: Creep, source: Source | StructureExtractor): ScreepsReturnCode {
    const harvestable = source instanceof Source ? source : Mine.mineralAt(source);
    if (harvestable === undefined) return ERR_INVALID_TARGET;
    const result = creep.harvest(harvestable);
    return result === ERR_NOT_OWNER ? ERR_NOT_IN_RANGE : result; // Owner errors are forwarded as a move.
  }

  private static mineralAt(extractor: StructureExtractor): Mineral | undefined {
    return extractor.pos.lookFor(LOOK_MINERALS)[0];
  }

  public isCreepAbleToContinue(creep: Creep): boolean {
    return creep.AssignedRoom.HasWorkableMiningPosition(this.targetId as MiningPosition['source'], this.targetPos);
  }

  public isCompleteWhenTargetValid(creep: Creep, source: Source | StructureExtractor): boolean {
    if (source instanceof StructureExtractor) {
      const mineral = Mine.mineralAt(source);
      if (!mineral) {
        this.isCompleteFlag = true;
        Logger.crit('Assigned extractor has no mineral beneath it.', {
          '<creep>': creep,
          extractor: source,
          pos: source.pos,
        });
        return true;
      }

      if (mineral.mineralAmount === 0) {
        // Force mines to refresh, to clear empty saved extractors
        creep.AssignedRoom.memory.mines = undefined;
        return true;
      }
    }
    if (Mine.isMiner(creep)) return false;

    const position = DeserializeRoomPosition(this.targetPos);
    const occupier = position.lookFor(LOOK_CREEPS).pop();
    if (occupier !== undefined && occupier.id !== creep.id) return true;

    return (source instanceof Source && source.energy === 0) || creep.store.getFreeCapacity(RESOURCE_ENERGY) === 0;
  }
}
