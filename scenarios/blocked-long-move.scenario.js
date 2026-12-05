'use strict';

const assert = require('node:assert/strict');
const { createWorld, spec } = require('screeps-integration-tests');
const { assertBotWorked } = require('screeps-integration-tests/assertions');
const { MOVE, INVADER_USER_ID } = require('screeps-integration-tests/constants');
const { posOf, exportDiagnostics } = require('./util');

// const TOP = 1;
// const TOP_RIGHT = 2;
const RIGHT = 3;
// const BOTTOM_RIGHT = 4;
// const BOTTOM = 5;
// const BOTTOM_LEFT = 6;
// const LEFT = 7;
// const TOP_LEFT = 8;

const ROOM = 'W0N1';
const USERNAME = 'bot';

const BLOCKED_CREEP = 'blocked';
const BLOCKER_CREEP = 'blocker';

const BLOCKED_POS = { roomName: ROOM, x: 20, y: 20 };
const BLOCKER_POS = { roomName: ROOM, x: 21, y: 20 };
const TARGET_POS = { roomName: ROOM, x: 22, y: 20 };

/**
 *  Defines a room with walls as follows:
 *
 *    # # # .
 *    # C B T
 *    # # # .
 *
 * # = Wall, . = Empty space
 * C = BLOCKED_CREEP
 * B = BLOCKER_CREEP
 * T = target
 *
 * The creep starts with a move task to T, and no move mode set.
 *
 * The creep is expected to set moveMode=long, and successfully find a path to the target.
 * It should try to move along the path, fail, and increment it's stuck counter.
 *
 */
async function run(opts = {}) {
  const world = await createWorld({
    ...opts,
    ticks: 5,
    rooms: [
      {
        name: ROOM,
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
            spec.creep(BLOCKED_POS.x, BLOCKED_POS.y, {
              name: BLOCKED_CREEP,
              roomName: ROOM,
              body: [{ type: MOVE, hits: 100 }],
            }),
            spec.creep(BLOCKER_POS.x, BLOCKER_POS.y, {
              name: BLOCKER_CREEP,
              userId: INVADER_USER_ID,
              roomName: ROOM,
              body: [{ type: MOVE, hits: 100 }],
            }),
          ],
        },
      },
    ],
    bots: [{ username: USERNAME, rooms: [ROOM] }],
    memory: 'common',
    memoryOverrides: {
      maxStuckTicks: 2,
      maxAvoidTicks: 3,
      creeps: {
        [BLOCKED_CREEP]: {
          role: 'Worker',
          room: ROOM,
          spawning: false,
          currentTask: {
            action: '👣',
            isCompleteFlag: false,
            targetPos: `${TARGET_POS.roomName}:${TARGET_POS.x}:${TARGET_POS.y}`,
            minDistance: 0,
          },
        },
      },
    },
  });

  try {
    // Assertions at T=0
    const botMem0 = await world.readMemory(USERNAME);
    const blockedCreepMem0 = botMem0.creeps[BLOCKED_CREEP];
    assert.equal(blockedCreepMem0.moveMode, undefined, 'the move mode must start uninitialized');
    assert.ok(!Number.isInteger(blockedCreepMem0.stuckTicks), 'the stuck counter must start uninitialized');
    assert.equal(botMem0.clearTasksOnReset, undefined, 'clearTasksOnReset must start uninitialized');
    assert.equal(blockedCreepMem0.intendedToMove, undefined, 'intendedToMove must start uninitialized');

    // Do the first tick, which should find a path in the long move mode
    await world.tick(1);

    // Assertions at T=1
    exportDiagnostics('blocked-long-move', world.report);
    assertBotWorked(world.report);
    const botMem1 = await world.readMemory(USERNAME);
    assert.equal(botMem1.clearTasksOnReset, false, 'clearTasksOnReset must set a default value of false');
    const blockedCreepMem1 = botMem1.creeps[BLOCKED_CREEP];
    const blockedCreep1 = await world.findOne({ room: ROOM, type: 'creep', name: BLOCKED_CREEP });
    const blocker1 = await world.findOne({ room: ROOM, type: 'creep', name: BLOCKER_CREEP });
    assert.equal(
      blockedCreepMem1.movePath.path,
      'W0N1:20:20|33',
      'the blocked creep should be able to find a path to the target',
    );
    assert.equal(
      blockedCreepMem1.moveMode,
      'long',
      'the blocked creep should set move mode to long on the first tick.' +
        ` creepMemory: ${JSON.stringify(blockedCreepMem1)}`,
    );
    assert.equal(
      blockedCreepMem1.intendedToMove,
      true,
      'the bot must register a move intent on the first tick.' + ` creepMemory: ${JSON.stringify(blockedCreepMem1)}`,
    );
    assert.ok(Number.isInteger(blockedCreepMem1.stuckTicks), 'the stuck counter must be initialized');
    assert.deepEqual(posOf(blockedCreep1), BLOCKED_POS, 'the blocked creep should not have moved');
    assert.deepEqual(posOf(blocker1), BLOCKER_POS, 'the blocker creep should not have moved');

    await world.tick(1);
    exportDiagnostics('blocked-long-move', world.report);
    assertBotWorked(world.report);
    const blockedCreepMem2 = (await world.readMemory(USERNAME)).creeps[BLOCKED_CREEP];
    const blockedCreep2 = await world.findOne({ room: ROOM, type: 'creep', name: BLOCKED_CREEP });
    assert.deepEqual(posOf(blockedCreep2), BLOCKED_POS, 'the blocked creep should still not have moved');
    assert.equal(
      blockedCreepMem2.moveMode,
      'long',
      'the blocked creep should still be in long mode after one 1 stuck tick',
    );
    assert.equal(
      blockedCreepMem2.stuckTicks,
      Number(blockedCreepMem1.stuckTicks) + 1,
      'a blocked long move must increment stuckTicks once',
    );
    assert.equal(blockedCreepMem2.intendedToMove, true, 'the restored path must register another blocked move intent');
    return world.report;
  } finally {
    await world.dispose();
  }
}

module.exports = { run };
