'use strict';

const assert = require('node:assert/strict');
const { createWorld, spec } = require('screeps-integration-tests');
const { assertBotWorked } = require('screeps-integration-tests/assertions');

const HOME = 'W0N1';
const OTHER = 'W0N2';
const USERNAME = 'bot';

const MAX_TICKS = 1000;
const EXTENSIONS_ORIGIN = { x: 15, y: 20 };
const TARGET_RCL = 2;

/**
 * Benchmark to time how long the bot takes to reach a certain RCL.
 */
async function run(opts = {}) {
  const world = await createWorld({
    ...opts,
    ticks: MAX_TICKS,
    rooms: [
      {
        name: HOME,
        roomFixture: 'rcl1-2source-owned-bare',
        roomOverrides: {
          append: [...Array(10).keys()].map(i =>
            spec.extension(EXTENSIONS_ORIGIN.x, EXTENSIONS_ORIGIN.y + i, { energy: 0, storeCapacity: 50 }),
          ),
        },
      },
      { name: OTHER, roomFixture: 'rcl0-1source-neutral' },
    ],
    bots: [{ username: USERNAME, rooms: [HOME] }],
    until: { maxTicks: MAX_TICKS, predicate: ({ report }) => report.finalRcl[HOME] >= TARGET_RCL },
  });

  try {
    await world.run();
    assertBotWorked(world.report);
    const finalRCL = await world.getRcl(HOME);
    console.log(`Reached RCL${finalRCL} in ${HOME} after ${world.ticksRun} ticks.`);
    assert.ok(finalRCL >= TARGET_RCL, `the room should have made it to RCL${TARGET_RCL}`);
    return world.report;
  } finally {
    await world.dispose();
  }
}

module.exports = { run };
