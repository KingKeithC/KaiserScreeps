'use strict';

const assert = require('node:assert/strict');
const { createWorld, spec } = require('screeps-integration-tests');
const { assertNoErrors } = require('screeps-integration-tests/assertions');
const { MOVE } = require('screeps-integration-tests/constants');

const USERNAME = 'bot';
const CREEP_NAME = 'route-test-worker';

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
 * At Init:
 * - bot only owns/sees room O
 * - O has a Worker with a Move task to within range 5 of {25, 25, T}.
 *
 * Succeeds:
 * - when move task isComplete
 * - AND worker within range 5 of {25, 25, T}.
 *
 * Fails:
 * - If not succeeds before 1000 max ticks.
 * - When Worker is in an X room
 * - OR move task isComplete
 *   - AND worker not within range 5 of {25, 25, T}
 */
async function run(opts = {}) {
  let succeeded = false;
  let taskReachedComplete = false;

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
            role: 'Worker',
            room: ORIGIN,
            spawning: false,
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
      const creeps = await currentWorld.find({ type: 'creep', name: CREEP_NAME, user: currentWorld.botId(USERNAME) });
      const worker = creeps[0];
      if (!worker) return;

      assert.ok(!INVADER_ROOMS.includes(worker.room), `${CREEP_NAME} entered invader room ${worker.room}`);

      const memory = await currentWorld.readMemory(USERNAME);
      const task = memory.creeps?.[CREEP_NAME]?.currentTask;
      taskReachedComplete ||= task?.isCompleteFlag === true;

      const inTargetRoom = worker.room === TARGET;
      const inRange = Math.abs(worker.x - TARGET_POS.x) <= 5 && Math.abs(worker.y - TARGET_POS.y) <= 5;

      if (task?.isCompleteFlag === true) {
        assert.ok(inTargetRoom && inRange, 'move task completed outside range 5 of the target');
        succeeded = true;
      }
    },
  });

  try {
    await world.run();
    assertNoErrors(world.report);
    assert.ok(taskReachedComplete, 'move task did not complete before the tick limit');
    assert.ok(succeeded, 'worker did not reach within range 5 of the target');
    return world.report;
  } finally {
    await world.dispose();
  }
}

module.exports = { run };
