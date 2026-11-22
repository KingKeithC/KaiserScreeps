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
      logLevelName: 'DEBUG',
      creeps: {
        [CREEP_NAME]: {
          role: 'Worker',
          room: HOME,
          spawning: false,
          currentTask: { action: '👣', isCompleteFlag: false, targetPos: `${HOME}:22:20`, minDistance: 0 },
        },
      },
    },
  });

  try {
    // Assertions at T=0
    const botMem0 = await world.readMemory(USERNAME);
    const blockedCreepMem0 = botMem0.creeps[CREEP_NAME];
    assert.equal(blockedCreepMem0.moveMode, undefined, 'the move mode must start uninitialized');
    assert.ok(!Number.isInteger(blockedCreepMem0.stuckTicks), 'the stuck counter must start uninitialized');
    assert.equal(botMem0.clearTasksOnReset, undefined, 'clearTasksOnReset must start uninitialized');
    assert.equal(blockedCreepMem0.intendedToMove, undefined, 'intendedToMove must start uninitialized');

    // Do the first tick, which should find a path in the long move mode
    await world.tick(1);

    // Assertions at T=1
    assertBotWorked(world.report);
    const botMem1 = await world.readMemory(USERNAME);
    assert.equal(botMem1.clearTasksOnReset, false, 'clearTasksOnReset must set a default value of false');
    const blockedCreepMem1 = botMem1.creeps[CREEP_NAME];
    const blockedCreep1 = await world.findOne({ room: HOME, type: 'creep', name: CREEP_NAME });
    const blocker1 = await world.findOne({ room: HOME, type: 'creep', name: BLOCKER_NAME });
    assert.ok(
      blockedCreepMem1.movePath && blockedCreepMem1.movePath.length > 1,
      'the blocked creep should be able to find a path that ignores the blocker creep' +
        `blockedCreepMem1.movePath: ${JSON.stringify(blockedCreepMem1.movePath)}`,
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
    assert.deepEqual({ x: blockedCreep1.x, y: blockedCreep1.y }, { x: 20, y: 20 }, 'the first move must be blocked');
    assert.deepEqual({ x: blocker1.x, y: blocker1.y }, { x: 21, y: 20 });

    await world.tick(1);
    assertBotWorked(world.report);
    const blockedCreepMem2 = (await world.readMemory(USERNAME)).creeps[CREEP_NAME];
    const blockedCreep2 = await world.findOne({ room: HOME, type: 'creep', name: CREEP_NAME });
    assert.deepEqual({ x: blockedCreep2.x, y: blockedCreep2.y }, { x: 20, y: 20 });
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
