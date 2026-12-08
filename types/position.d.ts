export type RoomPositionString = string;

export type StoreTargetable = _HasId & _HasRoomPosition & { store: GenericStoreBase };
export type ResourceContainer = StoreTargetable | Resource;
export type StoreAmount = NonNullable<ReturnType<GenericStoreBase['getUsedCapacity']>>;
export type ContainerAndAmount = [ResourceContainer, StoreAmount];

export type MoveMode = 'long' | 'avoidCreeps';

export interface MoveGoal {
  pos: RoomPosition;
  range: number;
}
export type MoveGoals = RoomPosition | MoveGoal | MoveGoal[];

export type SerializedPath = string;
export interface SerializedMovePath {
  path: SerializedPath;
  time: Game['time'];
  moveMode: MoveMode;
}

export interface MovePath {
  path: RoomPosition[];
  time: Game['time'];
  moveMode: MoveMode;
}

export interface NearestCandidate<T> {
  candidates: T[];
  nearest: T;
  path: MovePath | null;
  range: MoveGoal['range'];
}

export interface MoveCreepOpts extends MoveToOpts {
  path?: MovePath;
}
