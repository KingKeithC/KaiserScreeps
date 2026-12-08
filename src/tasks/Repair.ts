import { RegisterTask } from 'tasks/types';
import { TargetTask } from './TargetTask';

export class Repair extends TargetTask<AnyStructure> {
  static readonly action = '🛠️' as const;

  static {
    RegisterTask(this);
  }

  protected static override readonly requiredBodyPart = WORK;

  public constructor(target: AnyStructure) {
    super(target);
  }

  public extraToString(target: AnyStructure): string {
    return `%${((target.hits / target.hitsMax) * 100).toFixed(2)}`;
  }

  protected registerIntent(creep: Creep, target: NonNullable<AnyStructure>): ScreepsReturnCode {
    return creep.repair(target);
  }

  protected isIntentBlocked(): boolean {
    return false;
  }

  public isCreepAbleToContinue(creep: Creep): boolean {
    return creep.HasEnergy;
  }

  public isCompleteWhenTargetValid(creep: Creep, target: NonNullable<AnyStructure>): boolean {
    return target.hits >= target.hitsMax;
  }
}
