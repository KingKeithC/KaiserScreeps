import type { RoomPositionString } from 'types/position';

export type RoomOrName = Room | Room['name'];
export type ControllerSignText = NonNullable<StructureController['sign']>['text'];

export interface HostileInfo {
  type: 'creep' | BuildableStructureConstant;
  id: Id<_HasId & _HasRoomPosition>;
  ownerUsername: Owner['username'];
  pos: RoomPositionString;
  bodyCost?: number;
  partCounts?: { [part: string]: number };
}

export interface MiningPosition {
  source: Id<Source> | Id<StructureExtractor>;
  pos: RoomPositionString;
  priority: 1 | 2 | 3;
}

export interface MineralInfo {
  id: Id<Mineral>;
  density: DensityConstant;
  mineralAmount: Mineral['mineralAmount'];
  mineralType: MineralConstant;
  ticksToRegeneration?: Mineral['ticksToRegeneration'];
}

export interface DepositInfo {
  id: Id<Deposit>;
  depositType: DepositConstant;
  cooldown: Deposit['cooldown'];
  lastCooldown: Deposit['lastCooldown'];
  ticksToDecay: Deposit['ticksToDecay'];
}
