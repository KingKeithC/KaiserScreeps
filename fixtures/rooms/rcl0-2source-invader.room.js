'use strict';

const { spec } = require('screeps-integration-tests');
const { INVADER_USER_ID } = require('screeps-integration-tests/constants');
const { CORNER_WALLS } = require('./common');

const fixture = {
  memory: 'common',
  controller: spec.controller({ level: 0, x: 30, y: 32, userId: INVADER_USER_ID }),
  sources: [spec.source(14, 4), spec.source(4, 29)],
  hostiles: [spec.invader(25, 25, { name: 'FixtureInvader' })],
  terrain: { walls: CORNER_WALLS },
};

module.exports = { name: 'rcl0-2source-invader', fixture };
