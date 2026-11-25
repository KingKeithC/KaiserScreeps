'use strict';

const { spec } = require('screeps-integration-tests');
const { CORNER_WALLS } = require('./common');

const fixture = {
  memory: 'common',
  controller: spec.controller({ level: 1, x: 32, y: 32 }),
  sources: [spec.source(8, 12), spec.source(32, 15)],
  structures: [spec.spawn(15, 17)],
  terrain: { walls: [...Array.from({ length: 30 }, (_, index) => ({ x: index + 10, y: 5 })), ...CORNER_WALLS] },
};

module.exports = { name: 'rcl1-2source-owned-bare', fixture };
