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

const MAX_TICKS = 700;
const CLAIMABLE_ROOMS = [CLAIMABLE1, CLAIMABLE2, CLAIMABLE3];

async function run(opts = {}) {
  const world = await createWorld({
    ...colonyExpansion(),
    ...opts,
    ticks: MAX_TICKS,
    until: {
      maxTicks: MAX_TICKS,
      predicate: async ({ server, bots }) => {
        const { db, env } = server.common.storage;
        const gameTime = Number(await env.get(env.keys.GAMETIME));
        const controllers = await Promise.all(
          CLAIMABLE_ROOMS.map(room => db['rooms.objects'].findOne({ room, type: 'controller' })),
        );
        return controllers.every(
          controller =>
            controller?.reservation?.user === bots[USERNAME].id && controller.reservation.endTime - gameTime > 50,
        );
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
      unworkedClaims.map(claim => claim.roomName).sort(),
      [CLAIMABLE1, CLAIMABLE2, CLAIMABLE3].sort(),
      'the colony should have one unworked claim for each claim flag',
    );

    // Ensure we only have visibility on the origin room
    assert.deepEqual(rooms, [ORIGIN], 'only the origin room should be visible at the start of the scenario');

    // Run to completion
    await world.run();
    assertBotWorked(world.report);

    // Gather results for Assertions
    const memory = await world.readMemory(USERNAME);
    const creeps = await world.find({ type: 'creep', userId: world.botId(USERNAME) });
    const claimers = creeps.filter(creep => memory.creeps?.[creep.name]?.role === 'Claimer');
    const sources = await world.find({ type: 'source' });
    const sourceCount = sources.filter(source => [ORIGIN, ...CLAIMABLE_ROOMS].includes(source.room)).length;

    // Assert
    assert.equal(claimers.length, CLAIMABLE_ROOMS.length, 'there should be a claimer for each claimable room');
    assert.deepEqual(
      claimers.map(creep => memory.creeps[creep.name].currentTask?.targetPos?.split(':')[0]).sort(),
      [...CLAIMABLE_ROOMS].sort(),
      'each claimable room should have its own claimer',
    );

    const env = world.server.common.storage.env;
    const gameTime = Number(await env.get(env.keys.GAMETIME));
    for (const room of CLAIMABLE_ROOMS) {
      const controller = await world.findOne({ room, type: 'controller' });
      assert.equal(controller?.reservation?.user, world.botId(USERNAME), `${room} should be reserved by ${USERNAME}`);
      assert.ok(controller.reservation.endTime - gameTime > 50, `${room} should have more than 50 reservation ticks`);
    }

    // Make sure the origin room has a claim on each of the claimable rooms
    const originClaimedRooms = memory.rooms?.[ORIGIN]?.claimedNearby ?? [];
    for (const room of CLAIMABLE_ROOMS) {
      assert.ok(originClaimedRooms.includes(room), `${room} should be in ${ORIGIN}'s claimedNearby`);
    }
    return world.report;
  } finally {
    await world.dispose();
  }
}

module.exports = { run };
