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
    until: {
      maxTicks: MAX_TICKS,
      predicate: async state => {
        const memory = await state.readMemory(USERNAME);
        const claimedNearby = memory.rooms?.[ORIGIN]?.claimedNearby ?? [];
        return [CLAIMABLE1, CLAIMABLE2, CLAIMABLE3].every(room => claimedNearby.includes(room));
      },
    },
  });

  try {
    await world.tick(1);
    const initialState = world.evalInBot(
      'JSON.stringify({ rooms: Object.keys(Game.rooms), flags: Object.keys(Game.flags) })',
      USERNAME,
    );
    await world.tick(1);
    assertNoErrors(world.report);

    const { rooms, flags } = await initialState;
    assert.deepEqual(rooms, [ORIGIN], 'only the origin room should be visible at the start of the scenario');
    for (const flag of [ORIGIN_FLAG, CLAIMABLE1_FLAG, CLAIMABLE2_FLAG, CLAIMABLE3_FLAG]) {
      assert.ok(flags.includes(flag), `${flag} should be in Game.flags`);
    }

    // Run until we should have spawned a scout
    await world.tick(275);
    const scoutSpawned = world.evalInBot('Colony.Roles.Scout.GetGlobalCreepsInRole().length === 1', USERNAME);
    await world.tick(1);
    assertNoErrors(world.report);
    assert.ok(await scoutSpawned, 'a scout should have been spawned by now');

    // Run to completion
    await world.run();
    assertNoErrors(world.report);
    const memory = await world.readMemory(USERNAME);
    const claimedNearby = memory.rooms?.[ORIGIN]?.claimedNearby ?? [];
    for (const room of [CLAIMABLE1, CLAIMABLE2, CLAIMABLE3]) {
      assert.ok(claimedNearby.includes(room), `${room} should be claimed nearby`);
    }
    return world.report;
  } finally {
    await world.dispose();
  }
}

module.exports = { run };
