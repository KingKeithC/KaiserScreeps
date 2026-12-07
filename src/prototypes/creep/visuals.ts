import { Colours } from 'Data';

declare global {
  interface Creep {
    DrawPathInRoom(room: Room): void;
  }
}

Creep.prototype.DrawPathInRoom = function (this: Creep, room: Room): void {
  if (this.pos.roomName !== room.name) return;
  const path = this.MovePath;
  if (!path) return;
  const standingPosIndex = path?.path.findIndex(p => p.isEqualTo(this.pos));
  if (standingPosIndex === -1) return;
  for (let i = standingPosIndex; i < path.path.length - 1; i++) {
    const curr = path.path[i];
    const next = path.path[i + 1];
    if (!curr || !next) continue;
    if (curr.roomName !== room.name) continue;
    if (next.roomName !== room.name) continue;
    room.visual.line(curr.x, curr.y, next.x, next.y, {
      color: this.MoveMode === 'long' ? Colours.PATH_LONG : Colours.PATH_STUCK,
    });
  }
};
