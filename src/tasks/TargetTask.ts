/* eslint-disable @typescript-eslint/no-unused-vars */
import { TaskBase } from 'tasks/types';
import type { CreepTask, Targetable, TaskActionResult } from 'types/tasks';
import { DeserializeRoomPosition, SerializeRoomPosition } from 'utils/Collections';
import type { RoomPositionString } from 'types/position';
import { Logger } from 'utils/Logger';

export abstract class TargetTask<Target extends Targetable> extends TaskBase implements CreepTask {
  public targetId: Id<Target>;
  public targetPos: string;
  public movementRange: number;
  public isCompleteFlag = false;
  // Engine range of the intent; the creep must be this close before it registers the intent.
  protected static readonly minRangeToAct: number = 3;
  // Body part the intent consumes; a creep without an active one cannot continue.
  protected static readonly requiredBodyPart: BodyPartConstant | undefined = undefined;

  // With a preferred position the task is pinned to it and `range` is ignored.
  public constructor(target: Target, range?: number, preferredPosition?: RoomPosition | RoomPositionString);
  public constructor(target: Id<Target>, range: number, preferredPosition: RoomPosition | RoomPositionString);
  public constructor(
    target: Target | Id<Target>,
    range = TargetTask.minRangeToAct,
    preferredPosition?: RoomPosition | RoomPositionString,
  ) {
    super();
    this.targetId = typeof target === 'string' ? target : target.id;

    if (preferredPosition === undefined) {
      if (typeof target === 'string') throw new Error('A position is required for an ID target.');
      this.movementRange = range;
      this.targetPos = SerializeRoomPosition(target.pos);
    } else {
      const position =
        typeof preferredPosition === 'string' ? DeserializeRoomPosition(preferredPosition) : preferredPosition;
      this.targetPos = SerializeRoomPosition(position);
      this.movementRange = 0;

      if (typeof target !== 'string') {
        const actualRange = target.pos.getRangeTo(position);
        const minRangeToAct = (this.constructor as typeof TargetTask).minRangeToAct;
        if (actualRange > minRangeToAct)
          Logger.crit('Preferred target position is outside the task movement range.', {
            target,
            targetPosition: target.pos,
            allowedRange: minRangeToAct,
            preferredPosition: position,
            actualRange,
          });
      }
    }
  }

  get range(): number {
    return this.movementRange ?? (this.constructor as typeof TargetTask).minRangeToAct;
  }

  // Not cached: a cached RoomPosition would be persisted to Memory as a plain object and lose its prototype.
  get targetPosition(): RoomPosition {
    return DeserializeRoomPosition(this.targetPos);
  }

  protected movementResult(
    result: number,
    target?: Targetable,
    range = this.range,
    pos: RoomPosition = this.targetPosition,
  ): TaskActionResult {
    return { target: { pos }, range, result };
  }

  protected stationaryResult(
    result: number,
    target?: Targetable,
    range = this.range,
    pos: RoomPosition = this.targetPosition,
  ): TaskActionResult {
    if (result === ERR_NOT_IN_RANGE) {
      Logger.debug('Stationary result: not in range.', { target: target?.id, pos, range });
      result = OK;
    }
    return { target: { pos }, range, result };
  }

  // Convenent accessor to target
  get target(): Target | null {
    return Game.getObjectById(this.targetId);
  }

  protected isInActionRange(creep: Creep, target: Targetable): boolean {
    const range = (this.constructor as typeof TargetTask).minRangeToAct;
    return creep.pos.roomName === target.pos.roomName && creep.pos.inRangeTo(target.pos, range);
  }

  // Engine call for this task; reached only when in range and not blocked.
  protected abstract registerIntent(creep: Creep, target: NonNullable<Target>): number;

  actWhenTargetInvalid(_creep: Creep, _targetRoom: Room): TaskActionResult | null {
    return null;
  }

  /**
   *
   * Handles the case when the target is in a non-visible room.
   *
   * @param creep The creep performing the task.
   * @param targetPos The position of the target in the non-visible room.
   * @returns A TaskActionResult that moves us into the non-visible room.
   */
  actWhenTargetInNonVisibleRoom(creep: Creep, targetPos: RoomPosition): TaskActionResult | null {
    return this.movementResult(ERR_NOT_IN_RANGE, undefined, undefined, targetPos);
  }

  public act(creep: Creep): TaskActionResult | null {
    const target = this.target;
    if (target === null || target === undefined) {
      if (this.targetPosition.roomName in Game.rooms)
        return this.actWhenTargetInvalid(creep, Game.rooms[this.targetPosition.roomName]); // The target is in a visible room, and still can't see it, it must be invalid.
      return this.actWhenTargetInNonVisibleRoom(creep, this.targetPosition); // The target is in a non-visible room, it could be invalid or we might just need to move into the room.
    }

    if (!this.canContinue(creep)) return null;
    if (!this.isInActionRange(creep, target)) return this.movementResult(ERR_NOT_IN_RANGE, target);
    if (this.isIntentBlocked(creep, target)) return null;
    return this.movementResult(this.registerIntent(creep, target), target);
  }

  protected get completeWhenTargetIsNullAndInVisibleRoom() {
    return true;
  }
  protected get completeWhenTargetInNonVisibleRoom() {
    return false;
  }

  abstract isCreepAbleToContinue(creep: Creep): boolean;
  abstract isCompleteWhenTargetValid(creep: Creep, target: NonNullable<Target>): boolean;
  // Flags when this tick's intent is known to fail; the task then waits without registering it.
  protected abstract isIntentBlocked(creep: Creep, target: NonNullable<Target>): boolean;

  public handleOutcome(creep: Creep, result: TaskActionResult | null): TaskActionResult | null {
    this.handleTargetCompletion(creep);
    return this.handleOutcomeExtra(creep, result);
  }

  // Body parts never return once lost, so a missing required part ends the task.
  private canContinue(creep: Creep): boolean {
    const requiredPart = (this.constructor as typeof TargetTask).requiredBodyPart;
    if (requiredPart !== undefined && creep.getActiveBodyparts(requiredPart) === 0) return false;
    return this.isCreepAbleToContinue(creep);
  }

  private handleTargetCompletion(creep: Creep): void {
    // If creep can't continue, then we're done
    if (!this.canContinue(creep)) {
      this.isCompleteFlag = true;
      return;
    }

    // A resolved target means its room is visible, so only a missing target needs the room checks.
    const target = this.target;
    if (target !== null && target !== undefined) {
      this.isCompleteFlag = this.isCompleteWhenTargetValid(creep, target);
      return;
    }

    const targetPos = this.targetPosition;
    if (targetPos.roomName !== creep.pos.roomName)
      if (!(targetPos.roomName in Game.rooms)) {
        this.isCompleteFlag = this.completeWhenTargetInNonVisibleRoom;
        return;
      }

    if (targetPos.roomName in Game.rooms) {
      this.isCompleteFlag = this.completeWhenTargetIsNullAndInVisibleRoom;
      return;
    }

    Logger.warn('Target is null in a room that is not visible.', { '<creep>': creep, targetPos });
    this.isCompleteFlag = true;
  }

  // Override for task-specific result handling; the shared completion logic always runs first.
  protected handleOutcomeExtra(creep: Creep, result: TaskActionResult | null): TaskActionResult | null {
    return result;
  }

  abstract extraToString?(target: NonNullable<Target>): string;
  protected toStringDetails(): string {
    let extra = '';
    if (this.target !== null && this.extraToString !== undefined) extra = '(' + this.extraToString(this.target) + ')';
    return `on ${this.target ? String(this.target) : `[id ${this.targetId} @ ${this.targetPos}]`}${extra}`;
  }
}
