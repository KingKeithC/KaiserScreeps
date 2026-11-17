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

function colonyExpansion() {
  return {
    rooms: [
      {
        name: ORIGIN,
        controller: spec.controller({ level: 5, x: 30, y: 32 }),
        sources: [spec.source(15, 32), spec.source(32, 32)],
        structures: [spec.spawn(20, 20), spec.container(15, 33), spec.container(31, 32)],
      },
      { name: CLAIMABLE1, sources: [spec.source(14, 4), spec.source(4, 29)] },
      { name: CLAIMABLE2, sources: [spec.source(8, 40)] },
      { name: CLAIMABLE3, sources: [spec.source(41, 10), spec.source(16, 25)] },
    ],
    bots: [{ username: USERNAME, rooms: [ORIGIN] }],
    onTick: async (world, tick) => {
      if (tick === 0) {
        await world.exec(`Game.rooms['${ORIGIN}'].createFlag(10, 10, '${ORIGIN_FLAG}');`, USERNAME);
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
