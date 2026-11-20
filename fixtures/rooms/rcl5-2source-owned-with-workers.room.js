/* eslint-disable camelcase */
'use strict';

const { spec } = require('screeps-integration-tests');
const { WORK, MOVE, CARRY } = require('screeps-integration-tests/constants');

const EXTENSIONS_ORIGIN = { x: 23, y: 15 };
const ROOM_NAME = 'fixture';

function makeBody(...parts) {
  return parts.flatMap(([part, count]) => Array(count).fill({ type: part, hits: 100 }));
}

const fixture = {
  name: ROOM_NAME,
  controller: spec.controller({ level: 5, x: 30, y: 32 }),
  sources: [spec.source(15, 32), spec.source(32, 32)],
  structures: [
    spec.spawn(20, 20, { energy: 300 }),
    spec.container(15, 33),
    spec.container(31, 32),
    ...Array.from({ length: 5 }, (_row, row) =>
      Array.from({ length: 10 }, (_column, column) =>
        spec.extension(EXTENSIONS_ORIGIN.x + column, EXTENSIONS_ORIGIN.y + row + Math.floor(row / 2), {
          energy: 50,
          storeCapacity: 50,
        }),
      ),
    ).flat(),
  ],
  terrain: {
    walls: [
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
  },
};

module.exports = { name: 'rcl5-2source-owned-with-workers', fixture };
