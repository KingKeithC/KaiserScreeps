import { CreepExtra } from 'CreepExtra';
import { sum } from 'lodash';
import { RoomExtra } from 'RoomExtra';
import { GetValueByName } from 'utils/Collections';
import { DynamicQuotaRole } from './DynamicQuotaRole';

export abstract class EnergyBasedQuotaRole extends DynamicQuotaRole {
  GrowAmount = 1;
  GrowQuotaWhenEnergyAbove = 3000;
  ShrinkAmount = 1;
  ShrinkQuotaWhenEnergyBelow = 1000;

  rollingAvgEnergyInSources: { [roomName: Room['name']]: number } = {};
  private energySamplesByRoom: { [roomName: Room['name']]: number } = {};
  private deathLockoutTimes: { [roomName: Room['name']]: number } = {};
  DeathLockoutDuration = 100;

  override GetMinQuota(): number {
    return 1;
  }

  override GetMaxQuota(room: RoomExtra): number {
    return room.WorkableClaimedSources.length * 2;
  }

  protected ReduceQuotaForIdleCreep(creep: CreepExtra): void {
    const room = creep.AssignedRoom;
    if (
      Game.time - GetValueByName(this.deathLockoutTimes, room, () => 0) > this.DeathLockoutDuration &&
      this.GetRoomCreepsInRole(room).length > 1
    ) {
      this.ChangeQuota(room, -this.ShrinkAmount, false);
      this.deathLockoutTimes[room.name] = Game.time;
    }
  }

  override RoomTickStart(room: RoomExtra): void {
    const sourceEnergy = sum(
      room.colony.Logistics.Sources(room.WorkableAreaRoomNames, RESOURCE_ENERGY).map(source => source[1]),
    );
    const workerEnergy = sum(
      room.GetAssignedCreepsOfRole('Worker').map(creep => creep.store.getUsedCapacity(RESOURCE_ENERGY) ?? 0),
    );
    const energyInSources = sourceEnergy + workerEnergy;
    const sampleCount = GetValueByName(this.energySamplesByRoom, room, () => 0) + 1;
    const previousAverage = GetValueByName(this.rollingAvgEnergyInSources, room, () => 0);
    this.rollingAvgEnergyInSources[room.name] = previousAverage + (energyInSources - previousAverage) / sampleCount;
    this.energySamplesByRoom[room.name] = sampleCount;
  }

  override GetQuotaChange(room: RoomExtra): number {
    const energyInSources = GetValueByName(this.rollingAvgEnergyInSources, room, () => 0);
    this.log.info('Rolling Average Energy In Sources', {
      room: room.name,
      energyInSources,
      sampleCount: GetValueByName(this.energySamplesByRoom, room, () => 0),
    });
    this.rollingAvgEnergyInSources[room.name] = 0;
    this.energySamplesByRoom[room.name] = 0;
    if (energyInSources > this.GrowQuotaWhenEnergyAbove) return this.GrowAmount;
    return 0;
  }
}
