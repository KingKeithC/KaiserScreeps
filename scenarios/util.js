'use strict';

const fs = require('node:fs');
const path = require('node:path');

const DIAGNOSTICS_DIR = path.join(__dirname, '..', 'diagnostics');

const decode = str =>
  str.replace(/&#(x[0-9a-fA-F]+|\d+);/g, (_match, num) =>
    String.fromCodePoint(num[0] === 'x' ? parseInt(num.slice(1), 16) : parseInt(num, 10)),
  );

/** Recursively decode entities in all keys and string values, including array elements. */
function decodeDeep(v) {
  if (typeof v === 'string') return decode(v);
  if (typeof v === 'bigint') return v.toString();
  if (Array.isArray(v)) return v.map(decodeDeep);
  if (v && typeof v.toJSON === 'function') return decodeDeep(v.toJSON());
  if (v && typeof v === 'object') {
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [decode(k), decodeDeep(x)]));
  }
  return v;
}

/** Write the world report to diagnostics/ so failed runs can be inspected. Call before the final assertions. */
function exportDiagnostics(scenarioName, scenarioWorld) {
  const { report, server } = scenarioWorld;
  const diagnostics = { report, db: server.common.storage.db };

  console.log(`${scenarioName} @ T=${report.ticksRun}: Exporting Diagnostics...`);

  fs.mkdirSync(DIAGNOSTICS_DIR, { recursive: true });
  const file = path.join(
    DIAGNOSTICS_DIR,
    `${scenarioName}-T${report.ticksRun}-${new Date().toISOString().replace(/[:.]/g, '-')}.json`,
  );
  fs.writeFileSync(file, JSON.stringify(decodeDeep(diagnostics), null, 2));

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
