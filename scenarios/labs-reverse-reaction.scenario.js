'use strict';

const { createWorld, spec } = require('screeps-integration-tests');
const { assertBotWorked } = require('screeps-integration-tests/assertions');
const { MOVE } = require('screeps-integration-tests/constants');
const { makeBody, exportDiagnostics } = require('./util');

const MAX_TICKS = 50;

const ROOM = 'W1N1';
const USERNAME = 'bot';
const CREEP_NAME = 'heisenberg';

async function run(opts = {}) {
  const world = await createWorld({
    ...opts,
    ticks: MAX_TICKS,
    rooms: [
      {
        name: ROOM,
        roomFixture: 'rcl6-2source-owned-with-labs',
        roomOverrides: { creeps: [spec.creep(10, 12, { name: CREEP_NAME, roomName: ROOM, body: makeBody([MOVE]) })] },
      },
    ],
    bots: [{ username: USERNAME, rooms: [ROOM] }],
    memory: 'common',
    memoryOverrides: { creeps: { [CREEP_NAME]: { role: 'Worker', room: ROOM, spawning: false } } },
    until: { maxTicks: MAX_TICKS },
  });

  try {
    await world.run();
    exportDiagnostics('labs-reverse-reaction', world.report);
    assertBotWorked(world.report);
  } finally {
    await world.dispose();
  }
}

module.exports = { run };
