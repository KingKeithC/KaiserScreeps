'use strict';

const assert = require('node:assert/strict');
const { createWorld } = require('screeps-integration-tests');
const { assertBotWorked } = require('screeps-integration-tests/assertions');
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
      predicate: state => {
        const memory = state.report.finalMemory[USERNAME];
        const claimedNearby = memory.rooms?.[ORIGIN]?.claimedNearby ?? [];
        return [CLAIMABLE1, CLAIMABLE2, CLAIMABLE3].every(room => claimedNearby.includes(room));
      },
    },
  });

  try {
    // Must tick once to setup initial state
    await world.tick(1);

    // Fetch the inital state of the world from our bot's POV
    const initialState = world.evalInBot(
      `JSON.stringify({ rooms: Object.keys(Game.rooms), flags: Object.keys(Game.flags), unworkedClaims: Colony.Roles.Claimer.UnworkedClaims(Colony.Rooms.get('${ORIGIN}')) })`,
      USERNAME,
    );
    await world.tick(1);
    assertBotWorked(world.report);
    const { rooms, flags, unworkedClaims } = await initialState;

    // Ensure we can see each flag
    for (const flag of [ORIGIN_FLAG, CLAIMABLE1_FLAG, CLAIMABLE2_FLAG, CLAIMABLE3_FLAG]) {
      assert.ok(flags.includes(flag), `${flag} should be in Game.flags`);
    }

    // Ensure the flagged rooms are in the list of unworked claims
    assert.deepEqual(
      [...unworkedClaims].sort(),
      [CLAIMABLE1, CLAIMABLE2, CLAIMABLE3].sort(),
      'the colony should have one unworked claim for each claim flag',
    );

    // Ensure we only have visibility on the origin room
    assert.deepEqual(rooms, [ORIGIN], 'only the origin room should be visible at the start of the scenario');

    // Tick until we should have spawned a claimer
    await world.tick(270);
    const middleState = world.evalInBot(
      `JSON.stringify({ claimers: Colony.Roles.Claimer.GetGlobalCreepsInRole() })`,
      USERNAME,
    );
    await world.tick(1);
    assertBotWorked(world.report);
    const { claimers } = await middleState;
    assert.equal(claimers.length, 3, 'there should be a claimer for each claimable room by now');
    for (const claimer of claimers)
      assert.ok([CLAIMABLE1, CLAIMABLE2, CLAIMABLE3].some(room => claimer.memory.currentTask.targetPos.includes(room)));

    // Run to completion
    await world.run();
    assertBotWorked(world.report);
    const memory = await world.readMemory(USERNAME);

    // Make sure the origin room has a claim on each of the claimable rooms
    const originClaimedRooms = memory.rooms?.[ORIGIN]?.claimedNearby ?? [];
    for (const room of [CLAIMABLE1, CLAIMABLE2, CLAIMABLE3]) {
      assert.ok(originClaimedRooms.includes(room), `${room} should be in ${ORIGIN}'s claimedNearby`);
    }
    return world.report;
  } finally {
    await world.dispose();
  }
}

module.exports = { run };
