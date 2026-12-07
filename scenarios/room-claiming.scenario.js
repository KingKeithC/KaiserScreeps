'use strict';

const assert = require('node:assert/strict');
const { createWorld, spec } = require('screeps-integration-tests');
const { assertBotWorked } = require('screeps-integration-tests/assertions');
const { exportDiagnostics } = require('./util');
const { WORK, CARRY, MOVE, CLAIM } = require('screeps-integration-tests/constants');
const { assertAndSaveMetrics } = require('./metrics-regression');

const USERNAME = 'bot';
const ORIGIN = 'W0N1';
const ORIGIN_FLAG = 'originFlag';
const CLAIMABLE1 = 'W0N2';
const CLAIMABLE1_FLAG = 'Claim1';
const CLAIMABLE2 = 'W1N1';
const CLAIMABLE2_FLAG = 'Claim2';
const CLAIMABLE3 = 'W1N2';
const CLAIMABLE3_FLAG = 'Claim3';

const MAX_TICKS = 400;
const CLAIMABLE_ROOMS = [CLAIMABLE1, CLAIMABLE2, CLAIMABLE3];
const CLAIMABLE_FLAGS = [CLAIMABLE1_FLAG, CLAIMABLE2_FLAG, CLAIMABLE3_FLAG];

function makeBody(...parts) {
  return parts.flatMap(([part, count]) => Array(count).fill({ type: part, hits: 100 }));
}

async function run(opts = {}) {
  const seenCreepIds = new Set();
  const spawnedCreeps = [];

  const world = await createWorld({
    ...opts,
    ticks: MAX_TICKS,
    rooms: [
      {
        name: ORIGIN,
        roomFixture: 'rcl5-2source-owned-with-workers',
        roomOverrides: {
          creeps: [
            spec.creep(21, 20, { name: 'Worker1', body: makeBody([WORK, 10], [CARRY, 7], [MOVE, 9]) }),
            spec.creep(21, 20, { name: 'Worker2', body: makeBody([WORK, 10], [CARRY, 7], [MOVE, 9]) }),
            spec.creep(15, 33, { name: 'Miner1', body: makeBody([CARRY, 1], [WORK, 10], [MOVE, 5]) }),
            spec.creep(31, 32, { name: 'Miner2', body: makeBody([CARRY, 1], [WORK, 10], [MOVE, 5]) }),
          ],
        },
      },
      { name: CLAIMABLE1, roomFixture: 'rcl0-2source-neutral' },
      { name: CLAIMABLE2, roomFixture: 'rcl0-1source-neutral' },
      { name: CLAIMABLE3, roomFixture: 'rcl0-2source-neutral' },
    ],
    memory: 'common',
    memoryOverrides: {
      creeps: {
        Worker1: { role: 'Worker', room: ORIGIN, spawning: false },
        Worker2: { role: 'Worker', room: ORIGIN, spawning: false },
        Miner1: { role: 'Miner', room: ORIGIN, spawning: false },
        Miner2: { role: 'Miner', room: ORIGIN, spawning: false },
      },
    },
    bots: [{ username: USERNAME, rooms: [ORIGIN], gcl: { level: 4 } }],
    metrics: { every: 10, rooms: true },
    until: {
      maxTicks: MAX_TICKS,
      predicate: async ({ report, server, bots }) => {
        const { db } = server.common.storage;
        const controllers = await Promise.all(
          CLAIMABLE_ROOMS.map(room => db['rooms.objects'].findOne({ room, type: 'controller' })),
        );
        return controllers.every(
          controller =>
            controller?.reservation?.user === bots[USERNAME].id &&
            controller.reservation.endTime - report.ticksRun > 60,
        );
      },
    },
    onTick: async (state, tick) => {
      if (tick === 0) {
        const flags = state.server.common.storage.db['rooms.flags'];
        const user = state.botId(USERNAME);
        await flags.insert({ room: ORIGIN, user, data: `${ORIGIN_FLAG}~10~10~10~10` });
        await flags.insert({ room: CLAIMABLE1, user, data: `${CLAIMABLE1_FLAG}~25~25~10~10` });
        await flags.insert({ room: CLAIMABLE2, user, data: `${CLAIMABLE2_FLAG}~25~25~10~10` });
        await flags.insert({ room: CLAIMABLE3, user, data: `${CLAIMABLE3_FLAG}~25~25~10~10` });
      }
      const creeps = await state.server.common.storage.db['rooms.objects'].find({
        type: 'creep',
        user: state.botId(USERNAME),
      });
      for (const creep of creeps) {
        if (seenCreepIds.has(creep._id)) continue;
        seenCreepIds.add(creep._id);
        if (tick > 0) spawnedCreeps.push({ tick, isClaimer: (creep.body ?? []).some(part => part.type === CLAIM) });
      }
    },
  });

  try {
    // Must tick once to setup initial state
    await world.tick(1);

    // Fetch the inital state of the world from our bot's POV
    const initialState = world.evalInBot(
      `JSON.stringify({ rooms: Object.keys(Game.rooms), flags: Object.keys(Game.flags), unworkedClaims: (Colony.Rooms.get('${ORIGIN}').UnworkedClaims) })`,
      USERNAME,
    );
    await world.tick(1);
    exportDiagnostics('room-claiming', world.report);
    assertBotWorked(world.report);
    const { rooms, flags, unworkedClaims } = await initialState;

    // Ensure we can see each flag
    for (const flag of [ORIGIN_FLAG, ...CLAIMABLE_FLAGS]) {
      assert.ok(flags.includes(flag), `${flag} should be in Game.flags`);
    }

    // Ensure the flagged rooms are in the list of unworked claims
    assert.deepEqual(
      [...unworkedClaims].sort(),
      [...CLAIMABLE_ROOMS].sort(),
      'the colony should have one unworked claim for each claim flag',
    );

    // Ensure we only have visibility on the origin room
    assert.deepEqual(rooms, [ORIGIN], 'only the origin room should be visible at the start of the scenario');

    // Run to completion
    await world.run();
    exportDiagnostics('room-claiming', world.report);
    assertBotWorked(world.report);
    console.log(`Finished after ${world.report.ticksRun} ticks.`);

    // Gather results for Assertions
    const memory = await world.readMemory(USERNAME);
    const creeps = await world.find({ type: 'creep', userId: world.botId(USERNAME) });
    const claimers = creeps.filter(creep => memory.creeps?.[creep.name]?.role === 'Claimer');

    // Assert
    const firstClaimer = spawnedCreeps.findIndex(creep => creep.isClaimer);
    if (firstClaimer !== -1) {
      assert.deepEqual(
        spawnedCreeps.slice(firstClaimer, firstClaimer + CLAIMABLE_ROOMS.length).map(creep => creep.isClaimer),
        CLAIMABLE_ROOMS.map(() => true),
        'once the first claimer spawns, the claimers should spawn one after the other',
      );
    }
    assert.equal(claimers.length, CLAIMABLE_ROOMS.length, 'there should be a claimer for each claimable room');
    assert.deepEqual(
      claimers.map(creep => creep.room).sort(),
      [...CLAIMABLE_ROOMS].sort(),
      'each claimable room should have its own claimer standing in it',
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
    await assertAndSaveMetrics('room-claiming', world.report, [
      { room: ORIGIN, metric: 'creepCount', window: { endTick: 300 }, relativeTolerance: 0.25 },
      ...CLAIMABLE_ROOMS.map(room => ({ room, metric: 'creepCount', aggregator: 'latest' })),
    ]);
    return world.report;
  } finally {
    await world.dispose();
  }
}

module.exports = { run };
