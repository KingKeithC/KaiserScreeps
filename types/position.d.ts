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
  origin: RoomPositionString;
  goal: RoomPositionString;
  path: SerializedPath;
  time: Game['time'];
  moveMode: MoveMode;
  range: MoveGoal['range'];
  allowedRooms: Room['name'][];
  reversed?: boolean;
}

export interface MovePath {
  origin: RoomPosition;
  goal: RoomPosition;
  path: RoomPosition[];
  time: Game['time'];
  moveMode: MoveMode;
  range: MoveGoal['range'];
  allowedRooms: Room['name'][];
  reversed?: boolean;
}
