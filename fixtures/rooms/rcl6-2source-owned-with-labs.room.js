/* eslint-disable camelcase */
'use strict';

const { spec } = require('screeps-integration-tests');
const { CORNER_WALLS } = require('./common');

const LABS = [spec.lab(23, 10), spec.lab(23, 11), spec.lab(24, 10)];

const fixture = {
  memory: 'common',
  controller: spec.controller({ level: 5, x: 30, y: 32 }),
  sources: [spec.source(15, 32), spec.source(32, 32)],
  structures: [spec.spawn(20, 20, { energy: 300 }), ...LABS],
  terrain: { walls: CORNER_WALLS },
};

module.exports = { name: 'rcl6-2source-owned-with-labs', fixture, LABS };
