'use strict';

const assert = require('node:assert/strict');
const { createWorld, spec } = require('screeps-integration-tests');
const { assertBotWorked } = require('screeps-integration-tests/assertions');
const { MOVE, INVADER_USER_ID } = require('screeps-integration-tests/constants');

// const TOP = 1;
// const TOP_RIGHT = 2;
const RIGHT = 3;
// const BOTTOM_RIGHT = 4;
// const BOTTOM = 5;
// const BOTTOM_LEFT = 6;
// const LEFT = 7;
// const TOP_LEFT = 8;

const HOME = 'W0N1';
const USERNAME = 'bot';

const CREEP_NAME = 'blocked-move-creep';
const BLOCKER_NAME = 'stationary-blocker';

async function run(opts = {}) {
  const world = await createWorld({
    ...opts,
    ticks: 5,
    rooms: [
      {
        name: HOME,
        roomFixture: 'rcl1-2source-owned-bare',
        roomOverrides: {
          terrain: {
            walls: [
              { x: 19, y: 19 },
              { x: 20, y: 19 },
              { x: 21, y: 19 },
              { x: 19, y: 20 },
              { x: 19, y: 21 },
              { x: 20, y: 21 },
              { x: 21, y: 21 },
            ],
          },
          creeps: [
            spec.creep(20, 20, { name: CREEP_NAME, roomName: HOME, body: [{ type: MOVE, hits: 100 }] }),
            spec.creep(21, 20, {
              name: BLOCKER_NAME,
              userId: INVADER_USER_ID,
              roomName: HOME,
              body: [{ type: MOVE, hits: 100 }],
            }),
          ],
        },
      },
    ],
    bots: [{ username: USERNAME, rooms: [HOME] }],
    memoryOverrides: {
      creeps: {
        [CREEP_NAME]: {
          role: 'Worker',
          room: HOME,
          spawning: false,
          moveMode: 'long',
          stuckTicks: 0,
          movePaths: {
            long: {
              time: 0,
              moveMode: 'long',
              goal: `${HOME}:22:20`,
              origin: `${HOME}:20:20`,
              allowedRooms: [HOME],
              range: 0,
              path: `${HOME}:20:20|${RIGHT}`,
            },
          },
          currentTask: { action: '👣', isCompleteFlag: false, targetPos: `${HOME}:22:20`, minDistance: 0 },
        },
      },
    },
  });

  try {
    await world.tick(1);
    assertBotWorked(world.report);
    assert.equal((await world.readMemory(USERNAME)).clearTasksOnReset, false);
    const before = (await world.readMemory(USERNAME)).creeps[CREEP_NAME];
    const blockedCreep = await world.findOne({ room: HOME, type: 'creep', name: CREEP_NAME });
    const blocker = await world.findOne({ room: HOME, type: 'creep', name: BLOCKER_NAME });
    assert.equal(before.moveMode, 'long');
    assert.equal(before.intendedToMove, true, `the bot must register a move intent; memory: ${JSON.stringify(before)}`);
    assert.ok(Number.isInteger(before.stuckTicks), 'the stuck counter must be initialized');
    assert.deepEqual({ x: blockedCreep.x, y: blockedCreep.y }, { x: 20, y: 20 }, 'the first move must be blocked');
    assert.deepEqual({ x: blocker.x, y: blocker.y }, { x: 21, y: 20 });

    await world.tick(1);
    assertBotWorked(world.report);
    const after = (await world.readMemory(USERNAME)).creeps[CREEP_NAME];
    const stillBlocked = await world.findOne({ room: HOME, type: 'creep', name: CREEP_NAME });
    assert.deepEqual({ x: stillBlocked.x, y: stillBlocked.y }, { x: 20, y: 20 });
    assert.equal(after.moveMode, 'long');
    assert.equal(after.stuckTicks, Number(before.stuckTicks) + 1, 'a blocked long move must increment stuckTicks once');
    assert.equal(after.intendedToMove, true, 'the restored path must register another blocked move intent');
    return world.report;
  } finally {
    await world.dispose();
  }
}

module.exports = { run };
