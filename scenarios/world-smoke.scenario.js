'use strict';

const assert = require('node:assert/strict');
const { createWorld, spec } = require('screeps-integration-tests');
const { assertBotWorked, assertNoErrors } = require('screeps-integration-tests/assertions');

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
    memoryOverrides: { bot: { ...botMemory, frameworkSmoke: { ...botMemory.frameworkSmoke, started: true } } },
  });

  try {
    const serializedPosition = world.execInBot("SerializeRoomPosition(new RoomPosition(12, 34, 'E5N5'))", USERNAME);
    const deserializedPosition = world.execInBot(
      "DeserializeRoomPosition(SerializeRoomPosition(new RoomPosition(12, 34, 'E5N5')))",
      USERNAME,
    );
    const serializedPath = world.execInBot(
      `SerializePath([new RoomPosition(25, 25, 'E5N5'), new RoomPosition(25, 24, 'E5N5'), new RoomPosition(24, 24, 'E5N5')])`,
      USERNAME,
    );
    const deserializedPath = world.execInBot(
      `DeserializePath(SerializePath([new RoomPosition(25, 25, 'E5N5'), new RoomPosition(25, 24, 'E5N5'), new RoomPosition(24, 24, 'E5N5')]))`,
      USERNAME,
    );

    const unclampedTop = world.execInBot(
      "AddDirectionToPosition(new RoomPosition(10, 0, 'E5N5'), TOP, 1, false)",
      USERNAME,
    );
    const unclampedLeft = world.execInBot(
      "AddDirectionToPosition(new RoomPosition(0, 20, 'W0N1'), LEFT, 1, false)",
      USERNAME,
    );
    const unclampedRight = world.execInBot(
      "AddDirectionToPosition(new RoomPosition(49, 20, 'E5N5'), RIGHT, 1, false)",
      USERNAME,
    );
    const unclampedBottom = world.execInBot(
      "AddDirectionToPosition(new RoomPosition(10, 49, 'E5N5'), BOTTOM, 1, false)",
      USERNAME,
    );
    const clampedTop = world.execInBot("AddDirectionToPosition(new RoomPosition(10, 0, 'E5N5'), TOP, 1)", USERNAME);

    await world.tick(1);
    assert.ok((await serializedPosition) === 'E5N5:12:34');
    assert.ok(
      (await deserializedPosition).roomName === 'E5N5' &&
        (await deserializedPosition).x === 12 &&
        (await deserializedPosition).y === 34,
    );
    assert.ok((await serializedPath) === 'E5N5:25:25|17');
    assert.ok(
      (await deserializedPath).length === 3 &&
        (await deserializedPath)[0].roomName === 'E5N5' &&
        (await deserializedPath)[0].x === 25 &&
        (await deserializedPath)[0].y === 25 &&
        (await deserializedPath)[1].roomName === 'E5N5' &&
        (await deserializedPath)[1].x === 25 &&
        (await deserializedPath)[1].y === 24 &&
        (await deserializedPath)[2].roomName === 'E5N5' &&
        (await deserializedPath)[2].x === 24 &&
        (await deserializedPath)[2].y === 24,
    );

    assert.ok(
      (await unclampedTop).roomName === 'E5N4' && (await unclampedTop).x === 10 && (await unclampedTop).y === 49,
    );
    assert.ok(
      (await unclampedLeft).roomName === 'E0N1' && (await unclampedLeft).x === 49 && (await unclampedLeft).y === 20,
    );
    assert.ok(
      (await unclampedRight).roomName === 'E6N5' && (await unclampedRight).x === 0 && (await unclampedRight).y === 20,
    );
    assert.ok(
      (await unclampedBottom).roomName === 'E5N6' &&
        (await unclampedBottom).x === 10 &&
        (await unclampedBottom).y === 0,
    );
    assert.ok((await clampedTop).x === 10 && (await clampedTop).y === 0);

    await world.run();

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
