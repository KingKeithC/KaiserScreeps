'use strict';

const assert = require('node:assert/strict');
const { createWorld, spec } = require('screeps-integration-tests');
const { assertNoErrors } = require('screeps-integration-tests/assertions');
const { exportDiagnostics } = require('./util');
const { MOVE, STRUCTURE_CONTROLLER } = require('screeps-integration-tests/constants');

const MAX_TICKS = 55;
const OWNED_ROOM = 'W1N1';
const RESERVED_ROOM = 'W2N1';
const CREEP_NAME = 'signer';
const USERNAME = 'bot';

const OWNED_SIGN_TEXT = 'Owned Room by Me!';
const RESERVED_SIGN_TEXT = 'Reserved Room by Me!';

/**
 *
 * Verify that the SignController Task works as expected.
 *
 * Starts with an owned and reserved room, one scout, and each room having an unsigned controller.
 *
 * ControllerSign is set in both room's memory, and the creep is expected to select the sign task, and sign the controller.
 *
 */
async function run(opts = {}) {
  const world = await createWorld({
    ...opts,
    ticks: MAX_TICKS,
    rooms: [
      {
        name: OWNED_ROOM,
        fixture: 'rcl1-2source-owned-bare',
        roomOverrides: { controller: spec.controller({ level: 1, x: 25, y: 25 }) },
      },
      {
        name: RESERVED_ROOM,
        fixture: 'rcl0-1source-neutral',
        roomOverrides: {
          controller: spec.controller({ level: 0, x: 25, y: 25, userId: null }),
          creeps: [
            spec.creep(20, 20, { name: CREEP_NAME, roomName: RESERVED_ROOM, body: [{ type: MOVE, hits: 100 }] }),
          ],
        },
      },
    ],
    bots: [{ username: USERNAME, rooms: [OWNED_ROOM] }],
    memory: 'common',
    memoryOverrides: {
      creeps: { [CREEP_NAME]: { role: 'Scout', room: OWNED_ROOM, neverSeenRoomPathCost: 5 } },
      rooms: {
        [OWNED_ROOM]: { controllerSign: OWNED_SIGN_TEXT, claimedNearby: [RESERVED_ROOM] },
        [RESERVED_ROOM]: { controllerSign: RESERVED_SIGN_TEXT },
      },
    },
    until: {
      maxTicks: MAX_TICKS,
      predicate: async ({ server }) => {
        const { db } = server.common.storage;
        const ownedController = await db['rooms.objects'].findOne({ room: OWNED_ROOM, type: STRUCTURE_CONTROLLER });
        if (!ownedController || ownedController.sign?.text !== OWNED_SIGN_TEXT) return false;
        const reserController = await db['rooms.objects'].findOne({ room: RESERVED_ROOM, type: STRUCTURE_CONTROLLER });
        if (!reserController || reserController.sign?.text !== RESERVED_SIGN_TEXT) return false;
        return true;
      },
    },
  });

  try {
    await world.run();
    exportDiagnostics('sign-room-controller', world.report);
    assertNoErrors(world.report);

    const memory = await world.readMemory(USERNAME);
    const ownedMem = memory.rooms[OWNED_ROOM];
    const ownedController = await world.findOne({ room: OWNED_ROOM, type: STRUCTURE_CONTROLLER });
    const reserMem = memory.rooms[RESERVED_ROOM];
    const reserController = await world.findOne({ room: RESERVED_ROOM, type: STRUCTURE_CONTROLLER });

    assert.equal(ownedMem.controllerSign, OWNED_SIGN_TEXT, 'memory of owned room should have set controllerSign');
    assert.equal(reserMem.controllerSign, RESERVED_SIGN_TEXT, 'memory of reserved room should have set controllerSign');

    assert.equal(ownedController.sign?.text, OWNED_SIGN_TEXT, 'owned room controller should be signed correctly');
    assert.equal(reserController.sign?.text, RESERVED_SIGN_TEXT, 'reserved room controller should be signed correctly');

    return world.report;
  } finally {
    await world.dispose();
  }
}

module.exports = { run };
