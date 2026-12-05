'use strict';

const assert = require('node:assert/strict');
const { createWorld, spec } = require('screeps-integration-tests');
const { assertNoErrors } = require('screeps-integration-tests/assertions');
const { exportDiagnostics } = require('./util');
const { MOVE } = require('screeps-integration-tests/constants');

const HOME = 'W0N1';
const OTHER = 'W0N2';
const USERNAME = 'bot';
const CREEP_NAME = 'exit-test-creep';

function isExit(creep) {
  return creep.x === 0 || creep.x === 49 || creep.y === 0 || creep.y === 49;
}

async function run(opts = {}) {
  let previous = new Map();
  let observedExit = false;
  let crossedRoom = false;
  const initialMemory = opts.memoryOverrides ?? {};
  const botMemory = initialMemory[USERNAME] ?? initialMemory;
  const world = await createWorld({
    ...opts,
    rooms: [
      {
        name: HOME,
        roomFixture: 'rcl1-2source-owned-bare',
        roomOverrides: {
          creeps: [spec.creep(25, 2, { roomName: HOME, name: CREEP_NAME, body: [{ type: MOVE, hits: 100 }] })],
        },
      },
      { name: OTHER, roomFixture: 'rcl0-1source-neutral' },
    ],
    bots: [{ username: USERNAME, rooms: [HOME] }],
    memory: 'common',
    memoryOverrides: {
      [USERNAME]: {
        ...botMemory,
        creeps: {
          ...botMemory.creeps,
          [CREEP_NAME]: {
            ...botMemory.creeps?.[CREEP_NAME],
            role: 'Worker',
            room: HOME,
            currentTask: { action: '👣', isCompleteFlag: false, targetPos: `${OTHER}:25:25`, minDistance: 5 },
          },
        },
      },
    },
    ticks: 9,
    onTick: async currentWorld => {
      const current = new Map();
      for (const room of [HOME, OTHER]) {
        for (const creep of await currentWorld.find({ room, type: 'creep', user: currentWorld.botId(USERNAME) })) {
          const before = previous.get(creep.name);
          if (before && isExit(before)) {
            assert.ok(
              before.room !== creep.room || before.x !== creep.x || before.y !== creep.y,
              `${creep.name} remained on exit ${before.room}:${before.x}:${before.y}`,
            );
          }
          if (creep.name === CREEP_NAME) {
            observedExit ||= isExit(creep);
            crossedRoom ||= creep.room === OTHER;
          }
          current.set(creep.name, creep);
        }
      }
      previous = current;
    },
  });

  try {
    await world.run();
    exportDiagnostics('room-exit', world.report);
    assertNoErrors(world.report);
    assert.ok(observedExit, 'the test creep must reach an exit');
    assert.ok(crossedRoom, 'the test creep must cross into the neighboring room');
    return world.report;
  } finally {
    await world.dispose();
  }
}

module.exports = { run };
