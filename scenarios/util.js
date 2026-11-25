'use strict';

const getRangeTo = (p1, p2) => Math.max(Math.abs(p1.x - p2.x), Math.abs(p1.y - p2.y));

module.exports = {
  getRangeTo,
  makeBody: (...parts) => parts.map(p => ({ type: p, hits: 100 })),
  posOf: hasPos => ({ roomName: hasPos.room, x: hasPos.x, y: hasPos.y }),
  posEqual: (p1, p2) => p1.roomName === p2.roomName && p1.x === p2.x && p1.y === p2.y,
  inRangeTo: (p1, p2, range) => p2.roomName === p2.roomName && getRangeTo(p1, p2) <= range,
  isNearExit: pos => Math.min(pos.x, pos.y, 49 - pos.x, 49 - pos.y) <= 2,
};
