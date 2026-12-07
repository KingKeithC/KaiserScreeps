import { Filters } from 'utils/Collections';
import { IterRing } from 'utils/Position';
import { IsWalkable } from 'utils/RoomUtils';
import { TargetTask } from './TargetTask';
import { RegisterTask } from './types';
import type { CreepTask } from 'types/tasks';

export class SignController extends TargetTask<StructureController> implements CreepTask {
  static readonly action = '✍️' as const;

  static {
    RegisterTask(this);
  }

  static override minRangeToAct = 1;

  static GetSigningTask(controller: StructureController, content?: string): SignController | null {
    const signNeedsChanging =
      (content && (!controller.sign || controller.sign.text !== content)) || (!content && controller.sign);
    if (!signNeedsChanging) return null;
    if (!controller.room.IsWorkable) return null;
    return new SignController(controller);
  }

  constructor(target: StructureController, range = SignController.minRangeToAct) {
    const ring = Array.from(IterRing(target.room, target.pos, 1, 1));
    const possiblePositions = ring.map(([_r, pos]) => pos).filter(p => IsWalkable(p.x, p.y, target.room));
    const offRoadPositions = possiblePositions.filter(pos => !Filters.OverlapsRoad(pos));
    const best = offRoadPositions.length > 0 ? offRoadPositions[0] : possiblePositions[0];
    if (!best) throw new Error('No valid position found for signing the controller.');
    if (!target.room.ControllerSign) throw new Error('Controller has no sign.');
    super(target, range, best);
  }

  protected registerIntent(creep: Creep, target: StructureController): number {
    if (!target.room.ControllerSign) return creep.signController(target, '');
    return creep.signController(target, target.room.ControllerSign);
  }

  isCreepAbleToContinue(): boolean {
    return true;
  }

  isCompleteWhenTargetValid(creep: Creep, target: StructureController): boolean {
    if (!target.room.controller) return false;
    if (target.room.controller.sign?.text === target.room.ControllerSign) return true;
    return false;
  }

  protected isIntentBlocked(creep: Creep): boolean {
    const pos = this.targetRoomPosition;
    if (!pos) return true;

    // If there are other creeps on the target position, the intent is blocked.
    return IsWalkable(pos.x, pos.y, creep.room) && pos.lookFor(LOOK_CREEPS).some(c => c.id !== creep.id);
  }

  extraToString(target: StructureController): string {
    return `new: '${target.room.ControllerSign}'` ?? `old: '${target.room.controller?.sign?.text}'`;
  }
}
