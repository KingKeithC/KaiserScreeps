'use strict';

const assert = require('node:assert/strict');
const { createWorld, spec } = require('screeps-integration-tests');
const { assertBotWorked, assertNoErrors } = require('screeps-integration-tests/assertions');
const { exportDiagnostics } = require('./util');

const ROOM = 'W0N1';
const USERNAME = 'bot';

async function run(opts = {}) {
  const initialMemory = opts.memoryOverrides ?? {};
  const botMemory = initialMemory.bot ?? initialMemory;
  const world = await createWorld({
    ...opts,
    rooms: [spec.baseRoom(ROOM)],
    bots: [{ username: USERNAME, rooms: [ROOM] }],
    ticks: 10,
    memory: 'common',
    memoryOverrides: { bot: { ...botMemory, frameworkSmoke: { ...botMemory.frameworkSmoke, started: true } } },
  });

  try {
    await world.run();
    exportDiagnostics('world-smoke', world.report);
    assertBotWorked(world.report);
    assertNoErrors(world.report);
    assert.equal(world.report.ticksRun, 10);
    assert.equal(await world.getRcl(ROOM), 1);
    assert.equal((await world.find({ room: ROOM, type: 'source' })).length, 2);

    return world.report;
  } finally {
    await world.dispose();
  }
}

module.exports = { run };
