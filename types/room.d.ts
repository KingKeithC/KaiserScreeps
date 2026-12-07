import type { RoomPositionString } from 'types/position';

export interface HostileInfo {
  type: 'creep' | BuildableStructureConstant;
  id: Id<_HasId & _HasRoomPosition>;
  ownerUsername: string;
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
  mineralAmount: number;
  mineralType: MineralConstant;
  ticksToRegeneration?: number | undefined;
}

export interface DepositInfo {
  id: Id<Deposit>;
  depositType: DepositConstant;
  cooldown: number;
  lastCooldown: number;
  ticksToDecay: number;
}
