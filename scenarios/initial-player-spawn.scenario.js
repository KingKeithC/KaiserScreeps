'use strict';

const assert = require('node:assert/strict');
const { createWorld } = require('screeps-integration-tests');
const { assertBotWorked } = require('screeps-integration-tests/assertions');
const { exportDiagnostics } = require('./util');

const HOME = 'W0N1';
const OTHER = 'W0N2';
const USERNAME = 'bot';

const MAX_TICKS = 5;

async function run(opts = {}) {
  const world = await createWorld({
    ...opts,
    ticks: MAX_TICKS,
    rooms: [
      { name: HOME, roomFixture: 'rcl1-2source-owned-bare' },
      { name: OTHER, roomFixture: 'rcl0-1source-neutral' },
    ],
    memory: 'common',
    bots: [{ username: USERNAME, rooms: [HOME] }],
    logLevel: 'all',
  });
  const logMessages = [];
  const errorMessages = [];

  try {
    const bot = world.bots[USERNAME];

    // Capture output streams
    await bot._adapter.pubsub.subscribe(`user:${bot.id}/console`, event => {
      const { messages, error } = JSON.parse(event);
      logMessages.push(...(messages?.log || []));
      if (error) errorMessages.push(error);
    });

    await world.run(1);

    // Assert state after initial tick
    exportDiagnostics('initial-player-spawn', world.report);
    assertBotWorked(world.report);

    const spawn = await world.findOne({ room: HOME, type: 'spawn' });
    assert.ok(spawn?.spawning?.name, 'the spawn must have started spawning a creep');

    const memory = await world.readMemory(USERNAME);
    assert.equal(memory.creeps[spawn.spawning.name]?.role, 'Worker', 'the spawned creep must be a worker');

    const resetMsg = logMessages.filter(message => /Global state reset./.test(message));
    assert.ok(resetMsg.length === 1, 'bot log channel should have printed reset message');

    // Assert state after the MAX_TICKS'th tick
    await world.run();
    exportDiagnostics('initial-player-spawn', world.report);
    assertBotWorked(world.report);
    assert.equal(world.report.ticksRun, 5, 'the bot must run for all five ticks');
    assert.deepEqual(errorMessages, [], `bot error channel should be empty: ${errorMessages.join('\n')}`);

    return world.report;
  } finally {
    await world.dispose();
  }
}

module.exports = { run };
