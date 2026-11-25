'use strict';

const { spec } = require('screeps-integration-tests');

function makeBody(...parts) {
  return parts.flatMap(([part, count]) => Array(count).fill({ type: part, hits: 100 }));
}

function placeExtensions(origin, rows, rowWidth) {
  return Array.from({ length: rows }, (_row, row) =>
    Array.from({ length: rowWidth }, (_column, column) =>
      // eslint-disable-next-line @typescript-eslint/restrict-plus-operands
      spec.extension(origin.x + column, origin.y + row + Math.floor(row / 2), { energy: 50, storeCapacity: 50 }),
    ),
  ).flat();
}

module.exports = {
  makeBody,
  placeExtensions,
  CORNER_WALLS: [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 0, y: 1 },
    { x: 49, y: 0 },
    { x: 48, y: 0 },
    { x: 49, y: 1 },
    { x: 0, y: 49 },
    { x: 1, y: 49 },
    { x: 0, y: 48 },
    { x: 49, y: 49 },
    { x: 48, y: 49 },
    { x: 49, y: 48 },
  ],
};
