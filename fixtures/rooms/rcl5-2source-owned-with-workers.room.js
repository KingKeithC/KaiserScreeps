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
  creeps: [
    spec.creep(21, 20, { name: 'Worker1', roomName: ROOM_NAME, body: makeBody([WORK, 10], [CARRY, 7], [MOVE, 9]) }),
    spec.creep(21, 20, { name: 'Worker2', roomName: ROOM_NAME, body: makeBody([WORK, 10], [CARRY, 7], [MOVE, 9]) }),
    spec.creep(15, 33, { name: 'Miner1', roomName: ROOM_NAME, body: makeBody([CARRY, 1], [WORK, 10], [MOVE, 5]) }),
    spec.creep(31, 32, { name: 'Miner2', roomName: ROOM_NAME, body: makeBody([CARRY, 1], [WORK, 10], [MOVE, 5]) }),
  ],
  memoryOverrides: {
    creeps: {
      ['Worker1']: { role: 'Worker', room: ROOM_NAME, spawning: false },
      ['Worker2']: { role: 'Worker', room: ROOM_NAME, spawning: false },
      ['Miner1']: { role: 'Miner', room: ROOM_NAME, spawning: false },
      ['Miner2']: { role: 'Miner', room: ROOM_NAME, spawning: false },
    },
  },
};

module.exports = { name: 'rcl5-2source-owned-with-workers', fixture };
