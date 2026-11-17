'use strict';

const { spec } = require('screeps-integration-tests');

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

function colonyExpansion() {
  return {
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
    bots: [{ username: USERNAME, rooms: [ORIGIN] }],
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
