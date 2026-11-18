/* eslint-disable camelcase */
'use strict';

const { spec } = require('screeps-integration-tests');
const { WORK, MOVE, CARRY } = require('screeps-integration-tests/constants');

const USERNAME = 'bot';
const ORIGIN = 'W0N1';
const ORIGIN_FLAG = 'originFlag';
const CLAIMABLE1 = 'W0N2';
const CLAIMABLE1_FLAG = 'Claimed:W0N2';
const CLAIMABLE2 = 'W1N1';
const CLAIMABLE2_FLAG = 'Claimed:W1N1';
const CLAIMABLE3 = 'W1N2';
const CLAIMABLE3_FLAG = 'Claimed:W1N2';
const EXTENSIONS_ORIGIN = { x: 23, y: 15 };
const WORKER_NAME = 'Worker 1';
const MINER_NAMES = ['Miner 1', 'Miner 2'];

function makeBody(...parts) {
  return parts.flatMap(([part, count]) => Array(count).fill({ type: part, hits: 100 }));
}

function colonyExpansion() {
  return {
    memoryOverrides: {
      creeps: {
        [WORKER_NAME]: { role: 'Worker', room: ORIGIN, spawning: false },
        [MINER_NAMES[0]]: { role: 'Miner', room: ORIGIN, spawning: false },
        [MINER_NAMES[1]]: { role: 'Miner', room: ORIGIN, spawning: false },
      },
    },
    rooms: [
      {
        name: ORIGIN,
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
          spec.creep(21, 20, {
            name: WORKER_NAME,
            roomName: ORIGIN,
            body: makeBody([WORK, 10], [CARRY, 7], [MOVE, 9]),
          }),
          spec.creep(15, 33, {
            name: MINER_NAMES[0],
            roomName: ORIGIN,
            body: makeBody([CARRY, 1], [WORK, 10], [MOVE, 5]),
          }),
          spec.creep(31, 32, {
            name: MINER_NAMES[1],
            roomName: ORIGIN,
            body: makeBody([CARRY, 1], [WORK, 10], [MOVE, 5]),
          }),
        ],
      },
      {
        name: CLAIMABLE1,
        controller: spec.controller({ level: 0, x: 30, y: 32, userId: null }),
        sources: [spec.source(14, 4), spec.source(4, 29)],
      },
      {
        name: CLAIMABLE2,
        controller: spec.controller({ level: 0, x: 30, y: 32, userId: null }),
        sources: [spec.source(8, 40)],
      },
      {
        name: CLAIMABLE3,
        controller: spec.controller({ level: 0, x: 30, y: 32, userId: null }),
        sources: [spec.source(41, 10), spec.source(16, 25)],
      },
    ],
    bots: [{ username: USERNAME, rooms: [ORIGIN], gcl: { level: 4 } }],
    onTick: async (world, tick) => {
      if (tick === 0) {
        const flags = world.server.common.storage.db['rooms.flags'];
        const user = world.botId(USERNAME);
        await flags.insert({ room: ORIGIN, user, data: `${ORIGIN_FLAG}~10~10~10~10` });
        await flags.insert({ room: CLAIMABLE1, user, data: `${CLAIMABLE1_FLAG}~25~25~10~10` });
        await flags.insert({ room: CLAIMABLE2, user, data: `${CLAIMABLE2_FLAG}~25~25~10~10` });
        await flags.insert({ room: CLAIMABLE3, user, data: `${CLAIMABLE3_FLAG}~25~25~10~10` });
      }
    },
  };
}

module.exports = {
  colonyExpansion,
  USERNAME,
  ORIGIN,
  ORIGIN_FLAG,
  CLAIMABLE1,
  CLAIMABLE1_FLAG,
  CLAIMABLE2,
  CLAIMABLE2_FLAG,
  CLAIMABLE3,
  CLAIMABLE3_FLAG,
};
