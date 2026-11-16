import { RoomExtra } from 'RoomExtra';
import { GetValueByName } from 'utils/Collections';
import { CreepRoleBase } from './Role';

export abstract class DynamicQuotaRole extends CreepRoleBase {
  private currentRoomQuotas: { [roomName: RoomExtra['name']]: number } = {};
  private roomQuotaChangeCheckTimes: { [roomName: RoomExtra['name']]: number } = {};
  protected RoleQuotaChangeFrequency = 500;

  abstract GetQuotaChange(room: RoomExtra): number;

  GetMaxQuota(room: RoomExtra): number {
    return this.GetMinQuota(room);
  }

  private CurrentQuota(room: RoomExtra): number {
    const current = GetValueByName(this.currentRoomQuotas, room, () => this.GetRoomCreepsInRole(room).length);
    return (
      this.QuotaOverride(room, current) ?? Math.min(this.GetMaxQuota(room), Math.max(this.GetMinQuota(room), current))
    );
  }

  protected ChangeQuota(
    room: RoomExtra,
    quotaDelta: number | ((curr: number) => number),
    updateCheckTime = true,
    current = this.CurrentQuota(room),
    minQuota = this.GetMinQuota(room),
    maxQuota = this.GetMaxQuota(room),
  ): number {
    if (updateCheckTime) this.roomQuotaChangeCheckTimes[room.name] = Game.time;
    if (typeof quotaDelta !== 'number') quotaDelta = quotaDelta(current);
    let newQuota = current + quotaDelta;
    if (quotaDelta === 0 || newQuota === current) return current;

    if (newQuota > maxQuota) {
      this.log.warn('Clamping newQuota to maximum.', {
        '<room>': room,
        current,
        minQuota,
        newQuota,
        quotaDelta,
        maxQuota,
      });
      newQuota = maxQuota;
    }
    if (newQuota < minQuota) {
      this.log.warn('Clamping newQuota to minimum.', {
        '<room>': room,
        current,
        minQuota,
        newQuota,
        quotaDelta,
        maxQuota,
      });
      newQuota = minQuota;
    }
    if (newQuota === current) return current;

    this.log.info('Changing quota.', { '<room>': room, current, quotaDelta, newQuota });
    return (this.currentRoomQuotas[room.name] = newQuota);
  }

  protected TimeSinceQuotaUpdate(room: RoomExtra): number {
    return Game.time - GetValueByName(this.roomQuotaChangeCheckTimes, room, () => Game.time);
  }

  override GetRoomQuota(room: RoomExtra, current = this.CurrentQuota(room)): number {
    if (this.TimeSinceQuotaUpdate(room) > this.RoleQuotaChangeFrequency)
      return this.ChangeQuota(room, this.GetQuotaChange(room), true, current);
    return current;
  }
}
