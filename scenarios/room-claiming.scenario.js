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
  CLAIMABLE1_FLAG,
  CLAIMABLE2_FLAG,
  CLAIMABLE3_FLAG,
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
      until: async state => {
        const claimedNearby = await state.evalInBot(
          `JSON.stringify(Colony.Rooms.get('${ORIGIN}').ClaimedNearby)`,
          USERNAME,
        );
        if (claimedNearby.length !== 3) return false;
        return (
          claimedNearby.find(c => c === CLAIMABLE1) !== undefined &&
          claimedNearby.find(c => c === CLAIMABLE2) !== undefined &&
          claimedNearby.find(c => c === CLAIMABLE3) !== undefined
        );
      },
    },
  });

  try {
    await world.run(1);
    assertNoErrors(world.report);

    assert.ok(
      await world.evalInBot(`Game.flags['${ORIGIN_FLAG}'] !== undefined;`, 'the ORIGIN_FLAG should be in Game.flags'),
    );
    assert.ok(
      await world.evalInBot(
        `Game.flags['${CLAIMABLE1_FLAG}'] !== undefined;`,
        'the CLAIMABLE1_FLAG should be in Game.flags',
      ),
    );
    assert.ok(
      await world.evalInBot(
        `Game.flags['${CLAIMABLE2_FLAG}'] !== undefined;`,
        'the CLAIMABLE2_FLAG should be in Game.flags',
      ),
    );
    assert.ok(
      await world.evalInBot(
        `Game.flags['${CLAIMABLE3_FLAG}'] !== undefined;`,
        'the CLAIMABLE3_FLAG should be in Game.flags',
      ),
    );

    // Run until we should have spawned a scout
    await world.run(275);
    assertNoErrors(world.report);
    assert.ok(
      await world.evalInBot('Colony.Roles.Scout.GetGlobalCreepsInRole().length === 1', USERNAME),
      'a scout should have been spawned by now',
    );

    // Run to completion
    await world.run();
    assertNoErrors(world.report);
    return world.report;
  } finally {
    await world.dispose();
  }
}

module.exports = { run };
