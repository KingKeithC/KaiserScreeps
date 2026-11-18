'use strict';

const assert = require('node:assert/strict');
const { createWorld, spec } = require('screeps-integration-tests');
const { assertBotWorked, assertNoErrors } = require('screeps-integration-tests/assertions');

const ROOM = 'W0N1';

async function run(opts = {}) {
  const initialMemory = opts.memoryOverrides ?? {};
  const botMemory = initialMemory.bot ?? initialMemory;
  const world = await createWorld({
    ...opts,
    rooms: [spec.baseRoom(ROOM)],
    bots: [{ username: 'bot', rooms: [ROOM] }],
    ticks: 10,
    memoryOverrides: { bot: { ...botMemory, frameworkSmoke: { ...botMemory.frameworkSmoke, started: true } } },
  });

  try {
    await world.run();

    assertBotWorked(world.report);
    assertNoErrors(world.report);
    assert.equal(world.report.ticksRun, 10);
    assert.equal(await world.getRcl(ROOM), 1);
    assert.equal((await world.find({ room: ROOM, type: 'source' })).length, 2);
    assert.equal((await world.readMemory('bot')).frameworkSmoke.started, true);

    return world.report;
  } finally {
    await world.dispose();
  }
}

module.exports = { run };
