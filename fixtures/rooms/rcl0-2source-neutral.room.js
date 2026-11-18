'use strict';

const { spec } = require('screeps-integration-tests');

const fixture = {
  controller: spec.controller({ level: 0, x: 30, y: 32, userId: null }),
  sources: [spec.source(14, 4), spec.source(4, 29)],
};

module.exports = { name: 'rcl0-2source-neutral', fixture };
