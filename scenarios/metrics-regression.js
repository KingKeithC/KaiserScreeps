'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { MetricsReport, MetricsRegression } = require('screeps-integration-tests/metrics');

const METRICS_DIR = path.join(__dirname, 'metrics');

async function assertAndSaveMetrics(scenario, report, checks, { completionTolerance } = {}) {
  const baseline = JSON.parse(await fs.readFile(path.join(METRICS_DIR, `${scenario}.baseline.json`), 'utf8'));
  const regression = new MetricsRegression(MetricsReport.fromJSON(baseline.metrics));

  for (const { room, metric, ...options } of checks) {
    const result = regression.compare(report.metrics, 'rooms', room, metric, { direction: 'increase', ...options });
    assert.ok(
      result.passed,
      `${scenario}: ${room} ${metric} regressed (actual: ${result.actual}, baseline: ${result.expected})`,
    );
  }

  if (completionTolerance !== undefined) {
    if (typeof completionTolerance !== 'number') throw new TypeError(`${scenario}: invalid completion tolerance`);
    assert.ok(
      Number.isFinite(baseline.completionTicks) && baseline.completionTicks > 0,
      `${scenario}: invalid completion baseline`,
    );
    assert.ok(
      Number.isFinite(report.ticksRun) && report.ticksRun <= baseline.completionTicks * (1 + completionTolerance),
      `${scenario}: completion regressed (actual: ${report.ticksRun} ticks, baseline: ${baseline.completionTicks} ticks)`,
    );
  }

  await fs.mkdir(METRICS_DIR, { recursive: true });
  await fs.writeFile(path.join(METRICS_DIR, `${scenario}.json`), `${JSON.stringify(report.metrics, null, 2)}\n`);
}

module.exports = { assertAndSaveMetrics };
