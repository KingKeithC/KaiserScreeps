'use strict';

const assert = require('node:assert/strict');
const { createWorld, spec } = require('screeps-integration-tests');
const { assertBotWorked } = require('screeps-integration-tests/assertions');
const { MOVE } = require('screeps-integration-tests/constants');
const { posOf, posEqual, exportDiagnostics } = require('./util');

const MAX_TICKS = 50;

const ROOM = 'W1N1';
const USERNAME = 'bot';

const BLOCKED_CREEP = 'blocked';
const BLOCKER_CREEP = 'blocker';

const BLOCKED_POS = { roomName: ROOM, x: 20, y: 20 };
const BLOCKER_POS = { roomName: ROOM, x: 24, y: 20 };
const TARGET_POS = { roomName: ROOM, x: 25, y: 20 };
const CHECKPOINT1_POS = { roomName: ROOM, x: 22, y: 18 };
const CHECKPOINT2_POS = { roomName: ROOM, x: 22, y: 22 };

/**
 *  Defines a room with walls as follows:
 *
 *  . . . . . . p . . . . . .
 *  . # # # # # # # # # # # .
 *  . . . . C . . . B T . . .
 *  . # # # # # # # # # # # .
 *  . . . . . . P . . . . . .
 *
 * # = Wall, . = Empty space
 * C = BLOCKED_CREEP
 * B = BLOCKER_CREEP
 * T = target
 * p/P = checkpoints
 *
 * The creep is expected to initially path directly to T, getting stuck next to B because
 * when pathfinding in long move mode we ignore creeps.
 *
 * After being stuck for long enough (~4 ticks), the creep should switch to avoidCreeps move mode,
 * and then find a new path around to T, that goes through one of the checkpoints p or P.
 *
 * It should switch back into long move mode before reaching the target, but continue using the path
 * it found in the avoidCreeps move mode all the way to the target. If it were to find a new path when
 * it switches back to long move mode, then it would end up oscillating between the walls instead of
 * actually moving.
 *
 */
async function run(opts = {}) {
  let checkpoint1Hit = false;
  let checkpoint2Hit = false;

  const world = await createWorld({
    ...opts,
    ticks: MAX_TICKS,
    rooms: [
      {
        name: ROOM,
        roomFixture: 'rcl1-2source-owned-bare',
        roomOverrides: {
          terrain: {
            walls: [
              { x: 17, y: 19 },
              { x: 18, y: 19 },
              { x: 19, y: 19 },
              { x: 20, y: 19 },
              { x: 21, y: 19 },
              { x: 22, y: 19 },
              { x: 23, y: 19 },
              { x: 24, y: 19 },
              { x: 25, y: 19 },
              { x: 26, y: 19 },
              { x: 27, y: 19 },
              { x: 17, y: 21 },
              { x: 18, y: 21 },
              { x: 19, y: 21 },
              { x: 20, y: 21 },
              { x: 21, y: 21 },
              { x: 22, y: 21 },
              { x: 23, y: 21 },
              { x: 24, y: 21 },
              { x: 25, y: 21 },
              { x: 26, y: 21 },
              { x: 27, y: 21 },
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
      creeps: {
        [BLOCKER_CREEP]: { role: 'Defender', room: ROOM, spawning: false },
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
    until: {
      maxTicks: MAX_TICKS,
      predicate: async ({ server, bots }) => {
        const { db } = server.common.storage;
        const user = bots[USERNAME].id;
        const ownedCreeps = await db['rooms.objects'].find({ type: 'creep', user });
        const blocked = ownedCreeps.find(c => c.name === BLOCKED_CREEP);
        // Task ends if blocked creep dies.
        if (blocked) {
          const blockedPos = posOf(blocked);
          // Task ends if blocked creep reaches target.
          if (posEqual(blockedPos, TARGET_POS)) return true;
        }

        const blocker = ownedCreeps.find(c => c.name === BLOCKER_CREEP);
        // Task ends if blocker creep dies.
        if (blocker) {
          const blockerPos = posOf(blocker);
          // Task ends if blocked creep moves.
          if (!posEqual(blockerPos, BLOCKER_POS)) return true;
        }

        // Must not be done.
        return false;
      },
    },
    onTick: async state => {
      const user = state.botId(USERNAME);
      const ownedCreeps = await state.find({ type: 'creep', user });
      // Check if the blocked creep hit a checkpoint
      const blocked = ownedCreeps.find(c => c.name === BLOCKED_CREEP);
      if (!blocked) return;
      const blockedPos = posOf(blocked);
      if (posEqual(blockedPos, CHECKPOINT1_POS)) checkpoint1Hit = true;
      if (posEqual(blockedPos, CHECKPOINT2_POS)) checkpoint2Hit = true;
    },
  });

  try {
    await world.run();
    exportDiagnostics('oscilating-long-move', world.report);
    assertBotWorked(world.report);
    assert.ok(
      world.report.ticksRun > 10,
      'the test cannot complete in under 10 ticks due to movement' + ` ticksRun = ${world.report.ticksRun}`,
    );
    const ownedCreeps = await world.find({ type: 'creep', user: world.botId(USERNAME) });
    const blocked = ownedCreeps.find(c => c.name === BLOCKED_CREEP);
    const blocker = ownedCreeps.find(c => c.name === BLOCKER_CREEP);
    assert.ok(blocked, 'the blocked creep should be visible');
    assert.ok(blocked, 'the blocker creep should be visible');
    assert.deepEqual(posOf(blocked), TARGET_POS, 'the blocked creep should have made it to the target');
    assert.deepEqual(posOf(blocker), BLOCKER_POS, 'the blocker creep should not have moved');
    assert.ok(checkpoint1Hit || checkpoint2Hit, 'the blocked creep should have hit one of the checkpoints');
  } finally {
    await world.dispose();
  }
}

module.exports = { run };
