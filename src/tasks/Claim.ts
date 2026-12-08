import { RegisterTask } from 'tasks/types';
import { TargetTask } from './TargetTask';

export class Claim extends TargetTask<StructureController> {
  static readonly action = '🏁' as const;

  static {
    RegisterTask(this);
  }

  protected static override readonly minRangeToAct = 1;
  protected static override readonly requiredBodyPart = CLAIM;

  public constructor(
    controller: StructureController,
    public readonly claim = false, // false = 'reserve'
  ) {
    super(controller, 1);
  }

  /** The claim on a room's controller, or null if the room is not an active claim target. */
  public static ForRoom(room: Room): Claim | null {
    const controller = room.controller;
    if (!controller || controller.my) return null;
    if (room.ClaimFlags.length === 0 && !room.colony.AllClaimedNearby.has(room.name)) return null;
    return new Claim(controller, room.TryToClaim);
  }

  isCreepAbleToContinue(): boolean {
    return true; // If a claimer is a alive, then it's good to go
  }

  extraToString(target: StructureController): string {
    return `%${((target.progress / target.progressTotal) * 100).toFixed(2)}`;
  }

  public isCompleteWhenTargetValid(creep: Creep, target: StructureController): boolean {
    return target.owner?.username === creep.owner.username;
  }

  protected registerIntent(creep: Creep, target: StructureController): number {
    if (target.owner?.username !== undefined && target.owner?.username !== creep.owner.username)
      return creep.attackController(target);
    if (this.claim) return creep.claimController(target);
    return creep.reserveController(target);
  }

  protected isIntentBlocked(): boolean {
    return false;
  }
}
