'use strict';

const { spec } = require('screeps-integration-tests');
const { CORNER_WALLS } = require('./common');

const fixture = {
  memory: 'common',
  controller: spec.controller({ level: 0, x: 30, y: 32, userId: null }),
  sources: [spec.source(14, 4), spec.source(4, 29)],
  terrain: { walls: CORNER_WALLS },
};

module.exports = { name: 'rcl0-2source-neutral', fixture };
