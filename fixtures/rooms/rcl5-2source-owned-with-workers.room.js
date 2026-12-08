/* eslint-disable camelcase */
'use strict';

const { spec } = require('screeps-integration-tests');
const { CORNER_WALLS, placeExtensions } = require('./common');

const EXTENSIONS_ORIGIN = { x: 23, y: 15 };

const fixture = {
  memory: 'common',
  controller: spec.controller({ level: 5, x: 30, y: 32 }),
  sources: [spec.source(15, 32), spec.source(32, 32)],
  structures: [
    spec.spawn(20, 20, { energy: 300 }),
    spec.container(15, 33),
    spec.container(31, 32),
    ...placeExtensions(EXTENSIONS_ORIGIN, 5, 10),
  ],
  terrain: { walls: CORNER_WALLS },
};

module.exports = { name: 'rcl5-2source-owned-with-workers', fixture, EXTENSIONS_ORIGIN };
