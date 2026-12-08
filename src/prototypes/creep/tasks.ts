import { Mine, Transfer } from 'tasks';
import { DeserializeTask } from 'tasks/types';
import type { CreepRoleBase } from 'roles/Role';
import type { CreepTask } from 'types/tasks';
import { SerializeRoomPosition } from 'utils/Collections';
import { OK_MOVE_DONE } from 'utils/Position';

declare global {
  interface CreepMemory {
    currentTask?: CreepTask | null;
  }

  interface Creep {
    CurrentTask: CreepTask | null;
    BlockMovement: boolean;
    finishCurrentTask(): void;
    DoTasks(): void;
    IsAMiningMiner(): boolean;
    IsInAssignedMiningPosition(): boolean;
  }
}

Object.defineProperties(Creep.prototype, {
  CurrentTask: {
    configurable: true,
    get(this: Creep): CreepTask | null {
      if (this.TickCache.currentTask) return this.TickCache.currentTask;
      try {
        return (this.TickCache.currentTask = DeserializeTask(this.memory.currentTask));
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        this.log.crit('Failed to deserialize task; clearing it.', { errorMessage: message });
        this.memory.currentTask = undefined;
        return (this.TickCache.currentTask = null);
      }
    },
    set(this: Creep, value: CreepTask | null) {
      this.memory.currentTask = this.TickCache.currentTask = value;
    },
  },
  BlockMovement: {
    configurable: true,
    get(this: Creep): boolean {
      return this.TickCache.blockMovement;
    },
    set(this: Creep, value: boolean) {
      this.TickCache.blockMovement = value;
    },
  },
});

Creep.prototype.finishCurrentTask = function (this: Creep): void {
  const task = this.CurrentTask;
  if (!task) return;
  task.isCompleteFlag = true;
  this.CurrentTask = task;
};

function changeTask(creep: Creep, newTask: CreepTask | null = null): CreepTask | null {
  newTask ??= creep.room.SelectRoomTask(creep);
  newTask ??= creep.AssignedRoom.SelectRoomTask(creep);
  newTask ??= creep.role.SelectNextTask(creep);

  const state = creep.TickCache;
  if (newTask !== null && state.completedTasks.includes(newTask.toString())) {
    creep.log.warn('Selected a task already completed this tick; dropping it.', { newTask });
    state.jobsAvailable = false;
    return null;
  }

  const oldTask = creep.CurrentTask;
  creep.CurrentTask = newTask;

  // Log the transition as long as it's not None -> None.
  if (!newTask && oldTask) creep.log.info('Task unassigned.', { oldTask });
  else if (newTask && !oldTask) creep.log.info('Task assigned.', { newTask });
  else if (oldTask?.action === Transfer.action && newTask?.action === Transfer.action) {
    // If both old and new tasks are Transfer actions, ignore logging the transition
  } else if (oldTask && newTask) creep.log.info('Task reassigned.', { oldTask, newTask });

  if (newTask) {
    // If the transition ended with a new task, speak its action
    creep.say(newTask.action);

    // And clear the move path since we have a new task
    creep.MovePath = null;
  } else
    // If the transition was to nothing, set no jobs available
    // flag to prevent further task selecting
    state.jobsAvailable = false;

  return newTask;
}

function canStillAct(creep: Creep, maxAttempts: number): boolean {
  const state = creep.TickCache;

  // Don't act if we know we won't find a new job
  if (!state.jobsAvailable) return false;

  // Don't act if we already enqueued a move
  if (state.movementAttempted) return false;

  // Don't act if we are running low on CPU,
  // So long as we've acted at least once
  if (state.tasksAttempted > 0) {
    if (Game.cpu.getUsed() > Game.cpu.tickLimit * creep.colony.CpuSkipRatio) {
      creep.log.warn('CPU Used too high, skipping further actions.', {
        bucket: Game.cpu.bucket,
        used: Game.cpu.getUsed(),
        tickLimit: Game.cpu.tickLimit,
        tasksAttempted: state.tasksAttempted,
      });
      return false;
    }

    // Can't act if already tried and we're stuck
    if (creep.IsStuck) return false;
  }

  // If we have done less than the limit of tasks, then we're ok to keep trying
  return state.tasksAttempted <= maxAttempts;
}

function doTask(creep: Creep, currentTask: CreepTask | null): CreepTask | null {
  const state = creep.TickCache;

  // Select new Task if no current one, or it's complete
  const task = currentTask === null || currentTask.isCompleteFlag ? changeTask(creep) : currentTask;

  // Early return for no task found
  if (task === null) {
    creep.say('🤷');
    return null;
  }

  const taskResult = task.handleOutcome(creep, task.act(creep));
  state.tasksAttempted++;

  // Handle error / movement

  if (
    taskResult === null ||
    taskResult === undefined ||
    taskResult.result === ERR_NOT_ENOUGH_ENERGY ||
    taskResult.result === ERR_NOT_ENOUGH_RESOURCES
  ) {
    // Noop
  } else if (task.isCompleteFlag || taskResult.result === OK) {
    // Update non-idle flag since we acted successfully
    state.actedThisTick = true;
    // Acting means we are in range, so any stored path is spent.
    if (creep.memory.movePath !== undefined) creep.MovePath = null;
  } else if (taskResult.result === ERR_NOT_IN_RANGE && !state.blockMovement) {
    // We have to move
    const moveResult = creep.MoveCreep(taskResult.target.pos, { range: taskResult.range });
    if (moveResult === ERR_NO_PATH) {
      creep.log.warn('Cancelled task due to no path.', { task, taskResult });
      task.isCompleteFlag = true;
    } else if (moveResult !== ERR_TIRED && moveResult !== OK && moveResult !== OK_MOVE_DONE) {
      creep.log.debug('Unhandled move result.', { moveResult, task, taskResult });
    }
  } else if (!state.blockMovement) {
    creep.log.debug('Task result was not ok and not a move.', { task, taskResult });
    task.isCompleteFlag = true;
  }

  // Record completed task if it is marked as complete
  if (task.isCompleteFlag) state.completedTasks.push(task.toString());

  // Return the task we just attempted
  return task;
}

Creep.prototype.DoTasks = function (this: Creep): void {
  const maxAttempts = (this.role.constructor as typeof CreepRoleBase).MaxTaskAttempts;
  for (let i = 0; i < maxAttempts; i++) {
    if (!canStillAct(this, maxAttempts)) return;
    const task = doTask(this, this.CurrentTask);
    this.CurrentTask = task;
    // Only a finished task chains into another; an unfinished one has already used this tick's intent.
    if (task !== null && !task.isCompleteFlag) return;
  }
};

Creep.prototype.IsAMiningMiner = function (this: Creep): boolean {
  if (!Mine.isMiner(this)) return false;
  if (this.CurrentTask?.action !== Mine.action) return false;
  return true;
};

Creep.prototype.IsInAssignedMiningPosition = function (this: Creep): boolean {
  if (!this.IsAMiningMiner()) return false;

  const miningTask = this.CurrentTask as Mine;
  return miningTask.movementRange === 0 && SerializeRoomPosition(this.pos) === miningTask.miningPosition.pos;
};
