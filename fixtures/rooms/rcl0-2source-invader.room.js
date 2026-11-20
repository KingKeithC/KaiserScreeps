'use strict';

const { spec } = require('screeps-integration-tests');
const { INVADER_USER_ID } = require('screeps-integration-tests/constants');

const fixture = {
  controller: spec.controller({ level: 0, x: 30, y: 32, userId: INVADER_USER_ID }),
  sources: [spec.source(14, 4), spec.source(4, 29)],
  hostiles: [spec.invader(25, 25, { name: 'FixtureInvader' })],
  terrain: {
    walls: [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 0, y: 1 },
      { x: 49, y: 0 },
      { x: 48, y: 0 },
      { x: 49, y: 1 },
      { x: 0, y: 49 },
      { x: 1, y: 49 },
      { x: 0, y: 48 },
      { x: 49, y: 49 },
      { x: 48, y: 49 },
      { x: 49, y: 48 },
    ],
  },
};

module.exports = { name: 'rcl0-2source-invader', fixture };
