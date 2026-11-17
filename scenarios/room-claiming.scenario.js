'use strict';

const assert = require('node:assert/strict');
const { createWorld } = require('screeps-integration-tests');
const { assertNoErrors } = require('screeps-integration-tests/assertions');
const {
  colonyExpansion,
  ORIGIN,
  USERNAME,
  CLAIMABLE1,
  CLAIMABLE2,
  CLAIMABLE3,
  ORIGIN_FLAG,
} = require('./fixtures/colony-expansion');

const MAX_TICKS = 1000;

async function run(opts = {}) {
  const world = await createWorld({
    ...colonyExpansion(),
    ...opts,
    ticks: MAX_TICKS,
    until: {
      maxTicks: MAX_TICKS,
      predicate: async state => {
        const claimed = await state.evalInBot(`JSON.stringify(Colony.AllClaimedNearby)`, USERNAME);
        return (
          claimed.find(c => c === CLAIMABLE1) !== undefined &&
          claimed.find(c => c === CLAIMABLE2) !== undefined &&
          claimed.find(c => c === CLAIMABLE3) !== undefined
        );
      },
    },
  });

  try {
    await world.run(1);
    assertNoErrors(world.report);

    // Verify at least the origin flag was created
    const memory = await world.readMemory('bot');
    assert.ok(memory.flags[ORIGIN_FLAG] !== undefined, 'the ORIGIN_FLAG should have been created');

    await world.run();
    assertNoErrors(world.report);
    return world.report;
  } finally {
    await world.dispose();
  }
}

module.exports = { run };
