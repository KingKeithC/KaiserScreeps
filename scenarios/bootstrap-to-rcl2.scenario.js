'use strict';

const assert = require('node:assert/strict');
const { createWorld, spec } = require('screeps-integration-tests');
const { assertBotWorked } = require('screeps-integration-tests/assertions');
const { exportDiagnostics } = require('./util');
const { assertAndSaveMetrics } = require('./metrics-regression');

const HOME = 'W0N1';
const USERNAME = 'bot';

const MAX_TICKS = 600;
const EXTENSIONS_ORIGIN = { x: 15, y: 20 };
const TARGET_RCL = 2;

/**
 * Benchmark to time how long the bot takes to reach a certain RCL.
 */
async function run(opts = {}) {
  const world = await createWorld({
    ...opts,
    ticks: MAX_TICKS,
    rooms: [
      {
        name: HOME,
        roomFixture: 'rcl1-2source-owned-bare',
        roomOverrides: {
          append: [...Array(10).keys()].map(i =>
            spec.extension(EXTENSIONS_ORIGIN.x, EXTENSIONS_ORIGIN.y + i, { energy: 0, storeCapacity: 50 }),
          ),
        },
      },
    ],
    memory: 'common',
    bots: [{ username: USERNAME, rooms: [HOME] }],
    metrics: { every: 10, rooms: true },
    until: { maxTicks: MAX_TICKS, predicate: ({ report }) => report.finalRcl[HOME] >= TARGET_RCL },
  });

  try {
    await world.run();
    exportDiagnostics('bootstrap-to-rcl2', world.report);
    assertBotWorked(world.report);
    const finalRCL = await world.getRcl(HOME);
    console.log(`Reached RCL${finalRCL} in ${HOME} after ${world.report.ticksRun} ticks.`);
    if (finalRCL < TARGET_RCL) {
      const { metrics, ...summary } = world.report;
      console.log('Report summary:', JSON.stringify(summary, null, 1).slice(0, 3000));
      console.log(
        'Last metrics:',
        JSON.stringify((metrics?.[HOME] ?? metrics)?.slice?.(-3) ?? metrics, null, 1)?.slice(0, 3000),
      );
    }
    assert.ok(finalRCL >= TARGET_RCL, `the room should have made it to RCL${TARGET_RCL}`);
    await assertAndSaveMetrics(
      'bootstrap-to-rcl2',
      world.report,
      [
        { room: HOME, metric: 'creepCount', window: { endTick: 300 }, relativeTolerance: 0.25 },
        { room: HOME, metric: 'energyAvailable', window: { endTick: 300 }, relativeTolerance: 0.3 },
        { room: HOME, metric: 'rcl', window: { endTick: 300 } },
      ],
      { completionTolerance: 0.1 },
    );
    return world.report;
  } finally {
    await world.dispose();
  }
}

module.exports = { run };
