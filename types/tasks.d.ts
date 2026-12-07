export interface TaskClass<Task extends CreepTask = CreepTask> {
  readonly action: Task['action'];
  readonly prototype: Task;
}

export interface TaskActionResult {
  target: { pos: RoomPosition };
  result: number;
  range: number;
}

export interface CreepTask {
  readonly action: string;
  isCompleteFlag: boolean;
  toString(): string;
  act(creep: Creep): TaskActionResult | null;
  handleOutcome(creep: Creep, outcome: TaskActionResult | null): TaskActionResult | null;
}

export type Targetable = _HasId & _HasRoomPosition;
