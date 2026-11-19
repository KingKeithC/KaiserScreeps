'use strict';

const assert = require('node:assert/strict');
const { createWorld, spec } = require('screeps-integration-tests');
const { assertNoErrors } = require('screeps-integration-tests/assertions');

const HOME = 'W0N1';
const OTHER = 'W0N2';
const USERNAME = 'bot';

const MAX_TICKS = 5000;
const EXTENSIONS_ORIGIN = { x: 15, y: 20 };

/**
 * Benchmark to time how long the bot takes to reach RCL 2 and 3.
 */
async function run(opts = {}) {
  const milestones = {};
  const extensions = [];

  for (const i of [...Array(10).keys()])
    extensions.push(spec.extension(EXTENSIONS_ORIGIN.x, EXTENSIONS_ORIGIN.y + i, { energy: 0, storeCapacity: 50 }));

  const world = await createWorld({
    ...opts,
    ticks: MAX_TICKS,
    rooms: [
      { name: HOME, roomFixture: 'rcl1-2source-owned-bare', roomOverrides: { append: extensions } },
      { name: OTHER, roomFixture: 'rcl0-1source-neutral' },
    ],
    bots: [{ username: USERNAME, rooms: [HOME] }],
    until: { maxTicks: MAX_TICKS, predicate: () => milestones[3] !== undefined },
    onTick: async currentWorld => {
      const rcl = await currentWorld.getRcl(HOME);
      for (const level of [2, 3]) {
        if (rcl >= level && milestones[level] === undefined) {
          milestones[level] = currentWorld.report.ticksRun;
        }
      }
    },
  });

  try {
    await world.run();
    world.report.rclMilestones = milestones;
    console.log(
      `RCL benchmark (${HOME}): RCL 2: ${milestones[2] ?? 'not reached'}, RCL 3: ${milestones[3] ?? 'not reached'} ticks`,
    );
    assertNoErrors(world.report);
    assert.notEqual(milestones[3], undefined, `RCL 3 was not reached within ${MAX_TICKS} ticks`);
    return world.report;
  } finally {
    await world.dispose();
  }
}

module.exports = { run };
