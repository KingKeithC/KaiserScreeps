'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DIAGNOSTICS_DIR = path.join(__dirname, '..', 'diagnostics');

/** Write the world report to diagnostics/ so failed runs can be inspected. Call before the final assertions. */
function exportDiagnostics(scenarioName, scenarioWorld) {
  const { report, server } = scenarioWorld;
  const diagnostics = { report, env: server.common.storage.env };

  console.log(`${scenarioName} @ T=${report.ticksRun}: Exporting Diagnostics...`);

  fs.mkdirSync(DIAGNOSTICS_DIR, { recursive: true });
  const file = path.join(
    DIAGNOSTICS_DIR,
    `${scenarioName}-T${report.ticksRun}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
  );
  fs.writeFileSync(
    file,
    JSON.stringify(diagnostics, (_k, v) => (typeof v === 'bigint' ? v.toString() : v), 2),
  );
  return file;
}

const getRangeTo = (p1, p2) => Math.max(Math.abs(p1.x - p2.x), Math.abs(p1.y - p2.y));

module.exports = {
  exportDiagnostics,
  getRangeTo,
  makeBody: (...parts) => parts.map(p => ({ type: p, hits: 100 })),
  posOf: hasPos => ({ roomName: hasPos.room, x: hasPos.x, y: hasPos.y }),
  posEqual: (p1, p2) => p1.roomName === p2.roomName && p1.x === p2.x && p1.y === p2.y,
  inRangeTo: (p1, p2, range) => p2.roomName === p2.roomName && getRangeTo(p1, p2) <= range,
  isNearExit: pos => Math.min(pos.x, pos.y, 49 - pos.x, 49 - pos.y) <= 2,
};
