'use strict';

const { spec } = require('screeps-integration-tests');
const { CORNER_WALLS } = require('./common');

const fixture = {
  controller: spec.controller({ level: 0, x: 30, y: 32, userId: null }),
  sources: [spec.source(5, 39)],
  terrain: { walls: CORNER_WALLS },
};

module.exports = { name: 'rcl0-1source-neutral', fixture };
