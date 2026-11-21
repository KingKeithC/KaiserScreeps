'use strict';

const assert = require('node:assert/strict');
const { createWorld, spec } = require('screeps-integration-tests');
const { assertNoErrors } = require('screeps-integration-tests/assertions');
const { MOVE, INVADER_USER_ID } = require('screeps-integration-tests/constants');

const USERNAME = 'bot';
const CREEP_NAME = 'route-test-scout';

const ORIGIN = 'W3N3';
const TARGET = 'W5N4';
const NEUTRAL_ROOMS = ['W3N4', 'W3N5', 'W4N5', 'W5N5'];
const INVADER_ROOMS = ['W4N3', 'W4N4', 'W5N3'];

const TARGET_POS = { x: 25, y: 25 };

const MAX_TICKS = 160;
const MAX_STATIONARY_TICKS = 2;
const MAX_TICKS_TO_BYPASS_INVADER_ROOM = 50;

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
  let previousScoutPosition;
  let previousScoutRoom;
  let exitedW4N3 = false;
  let enteredW3N4AfterExit = false;
  let ticksSinceW4N3Exit = 0;
  let stationaryTicks = 0;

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
    bots: [
      { username: USERNAME, rooms: [ORIGIN] },
      { username: 'Invader', userId: INVADER_USER_ID },
    ],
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
            neverSeenRoomPathCost: 1,
            currentTask: { action: '👣', isCompleteFlag: false, targetPos: `${TARGET}:25:25`, minDistance: 5 },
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
      if (previousScoutRoom === 'W4N3' && scout.room !== 'W4N3') exitedW4N3 = true;
      assert.ok(!exitedW4N3 || scout.room !== 'W4N3', `${CREEP_NAME} re-entered W4N3 after exiting`);
      previousScoutRoom = scout.room;
      if (exitedW4N3 && scout.room === 'W3N4') enteredW3N4AfterExit = true;
      if (exitedW4N3 && !enteredW3N4AfterExit) ticksSinceW4N3Exit++;
      assert.ok(
        !exitedW4N3 || enteredW3N4AfterExit || ticksSinceW4N3Exit <= MAX_TICKS_TO_BYPASS_INVADER_ROOM,
        `${CREEP_NAME} did not enter W3N4 within ${MAX_TICKS_TO_BYPASS_INVADER_ROOM} ticks of exiting W4N3; ` +
          `at ${scout.room}:${scout.x}:${scout.y} with path ${JSON.stringify(memory.creeps?.[CREEP_NAME]?.movePaths?.long)}`,
      );

      const scoutPosition = `${scout.room}:${scout.x}:${scout.y}`;
      stationaryTicks = scoutPosition === previousScoutPosition ? stationaryTicks + 1 : 0;
      previousScoutPosition = scoutPosition;
      assert.ok(
        stationaryTicks <= MAX_STATIONARY_TICKS,
        `${CREEP_NAME} remained at ${scoutPosition} for ${stationaryTicks + 1} ticks`,
      );

      if (task?.action !== '👣' && !isInTargetRange(scout)) {
        assert.fail(
          `${CREEP_NAME} no longer has a move task and is outside range 5 of the target at ${scoutPosition}; ` +
            `memory ${JSON.stringify({
              currentTask: memory.creeps?.[CREEP_NAME]?.currentTask,
              intendedToMove: memory.creeps?.[CREEP_NAME]?.intendedToMove,
              moveMode: memory.creeps?.[CREEP_NAME]?.moveMode,
              stuckTicks: memory.creeps?.[CREEP_NAME]?.stuckTicks,
              movePaths: memory.creeps?.[CREEP_NAME]?.movePaths,
            })}`,
        );
      }

      if (task?.action === '👣' && task.isCompleteFlag === true) {
        assert.ok(isInTargetRange(scout), 'move task completed outside range 5 of the target');
        succeeded = true;
      } else if (task === null && isInTargetRange(scout)) {
        succeeded = true;
      }

      assert.ok(
        !('avoidCreeps' in (memory.creeps?.[CREEP_NAME]?.movePaths ?? {})),
        'the scout should not have saved an "avoidCreeps" path',
      );

      assert.ok(
        succeeded || (memory.creeps?.[CREEP_NAME]?.intendedToMove ?? false),
        'the scout should intendToMove on every tick until it reaches the goal;' +
          ` pos = ${scoutPosition} memory = ${JSON.stringify(memory.creeps?.[CREEP_NAME])}`,
      );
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
