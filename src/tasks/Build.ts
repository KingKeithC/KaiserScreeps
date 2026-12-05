import { RegisterTask } from 'tasks/types';
import { TargetTask } from './TargetTask';

export class Build extends TargetTask<ConstructionSite<BuildableStructureConstant>> {
  static readonly action = '🏗️' as const;

  static {
    RegisterTask(this);
  }

  protected static override readonly requiredBodyPart = WORK;

  public constructor(target: ConstructionSite<BuildableStructureConstant>) {
    super(target);
  }

  extraToString(target: ConstructionSite<BuildableStructureConstant>): string {
    const progress = (target.progress / target.progressTotal) * 100;
    return `%${progress.toExponential(2)}`;
  }

  protected registerIntent(creep: Creep, target: ConstructionSite<BuildableStructureConstant>): ScreepsReturnCode {
    return creep.build(target);
  }

  protected isIntentBlocked(): boolean {
    return false;
  }

  public isCreepAbleToContinue(creep: Creep): boolean {
    return creep.HasEnergy;
  }

  public isCompleteWhenTargetValid(creep: Creep, target: ConstructionSite<BuildableStructureConstant>): boolean {
    return target.progress >= target.progressTotal;
  }
}
