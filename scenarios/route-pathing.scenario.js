'use strict';

const assert = require('node:assert/strict');
const { createWorld, spec } = require('screeps-integration-tests');
const { assertNoErrors } = require('screeps-integration-tests/assertions');
const { MOVE } = require('screeps-integration-tests/constants');

const USERNAME = 'bot';
const CREEP_NAME = 'route-test-scout';

const ORIGIN = 'W0N0';
const TARGET = 'W2N1';
const NEUTRAL_ROOMS = ['W0N1', 'W0N2', 'W1N2', 'W2N2'];
const INVADER_ROOMS = ['W1N0', 'W1N1', 'W2N0'];

const TARGET_POS = { x: 25, y: 25 };

const MAX_TICKS = 1000;

/**
 * Defines a world in the shape of:
 *
 *     N N N
 *     T X N
 *     X X O
 *
 * O   = rcl1-2source-owned-bare
 * T/N = rcl0-2source-neutral
 * X   = 2source-invader
 *
 * Scouts are expected to navigate through the fog of war from O to T.
 * They have no initial knowledge of the map, so will try to take the shortest
 * path through the X rooms.
 *
 * They should see that the X rooms are not pathable and then re-path around the X rooms,
 * spending at little time as possible lingering in the X rooms.
 *
 * Non-Scouts should not enter an X room at all.
 *
 * At Init:
 * - bot only owns/sees room O
 * - O has a Scout with a Move task to within range 5 of {25, 25, T}.
 *
 * Succeeds when all:
 * - Move task isComplete
 * - Scout within range 5 of {25, 25, T}.
 *
 * Fails when any:
 * - Max ticks is reached.
 * - Creep other than Scout is in an X room
 * - Scout is in an X room AND more than 2 tiles from an exit/edge
 * - Scout's task is not a move task AND not within range 5 of {25, 25, T}
 */
async function run(opts = {}) {
  let succeeded = false;

  const isNearExit = creep => Math.min(creep.x, creep.y, 49 - creep.x, 49 - creep.y) <= 2;
  const isInTargetRange = creep =>
    creep.room === TARGET && Math.abs(creep.x - TARGET_POS.x) <= 5 && Math.abs(creep.y - TARGET_POS.y) <= 5;

  const initialMemory = opts.memoryOverrides ?? {};
  const botMemory = initialMemory[USERNAME] ?? initialMemory;
  const world = await createWorld({
    ...opts,
    ticks: MAX_TICKS,
    rooms: [
      {
        name: ORIGIN,
        roomFixture: 'rcl1-2source-owned-bare',
        roomOverrides: {
          creeps: [spec.creep(25, 25, { roomName: ORIGIN, name: CREEP_NAME, body: [{ type: MOVE, hits: 100 }] })],
        },
      },
      { name: TARGET, roomFixture: 'rcl0-2source-neutral' },
      ...NEUTRAL_ROOMS.map(name => ({ name, roomFixture: 'rcl0-2source-neutral' })),
      ...INVADER_ROOMS.map(name => ({ name, roomFixture: 'rcl0-2source-invader' })),
    ],
    bots: [{ username: USERNAME, rooms: [ORIGIN] }],
    memoryOverrides: {
      [USERNAME]: {
        ...botMemory,
        creeps: {
          ...botMemory.creeps,
          [CREEP_NAME]: {
            ...botMemory.creeps?.[CREEP_NAME],
            role: 'Scout',
            room: ORIGIN,
            spawning: false,
            avoidNeverSeenRooms: false,
            currentTask: {
              action: '\ud83d\udc63',
              isCompleteFlag: false,
              targetPos: `${TARGET}:25:25`,
              minDistance: 5,
            },
          },
        },
      },
    },
    until: { maxTicks: MAX_TICKS, predicate: () => succeeded },
    onTick: async currentWorld => {
      const memory = await currentWorld.readMemory(USERNAME);
      const ownedCreeps = await currentWorld.find({ type: 'creep', user: currentWorld.botId(USERNAME) });

      for (const creep of ownedCreeps) {
        if (!INVADER_ROOMS.includes(creep.room)) continue;

        const creepMemory = memory.creeps?.[creep.name];
        if (creepMemory?.role !== 'Scout') {
          assert.fail(`${creep.name} (role ${creepMemory?.role ?? 'unknown'}) entered invader room ${creep.room}`);
        }

        if (!isNearExit(creep)) {
          assert.fail(
            `Scout ${creep.name} remained more than 2 tiles from an exit in invader room ${creep.room}:${creep.x}:${creep.y}`,
          );
        }
      }

      const scout = ownedCreeps.find(creep => creep.name === CREEP_NAME);
      if (!scout) assert.fail(`${CREEP_NAME} disappeared before completing the move task`);

      const task = memory.creeps?.[CREEP_NAME]?.currentTask;

      if (task?.action !== '\ud83d\udc63' && !isInTargetRange(scout)) {
        assert.fail(`${CREEP_NAME} no longer has a move task and is outside range 5 of the target`);
      }

      if (task?.action === '\ud83d\udc63' && task.isCompleteFlag === true) {
        assert.ok(isInTargetRange(scout), 'move task completed outside range 5 of the target');
        succeeded = true;
      }
    },
  });

  try {
    await world.run();
    assertNoErrors(world.report);
    assert.ok(world.report.ticksRun < MAX_TICKS, `scenario reached the ${MAX_TICKS}-tick limit without completing`);
    assert.ok(succeeded, 'scout move task did not complete within range 5 of the target');
    return world.report;
  } finally {
    await world.dispose();
  }
}

module.exports = { run };
