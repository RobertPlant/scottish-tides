import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getDaylight, getHeightAxis, getNiceStep, mergeCurvePoints, sampleCurveAt } from './tide-chart';

const HOUR = 3600_000;
const getX = (t: number) => t / HOUR;

test('getNiceStep rounds to 1, 2 or 5 of a power of ten', () => {
  assert.deepEqual([0.12, 0.25, 0.6, 0.8, 1.4, 4].map(getNiceStep), [0.1, 0.2, 0.5, 1, 1, 5]);
});

test('mergeCurvePoints puts the exact high and low waters into the series, in time order', () => {
  const series = [0, 2, 4].map(hour => ({ time: new Date(hour * HOUR), height: hour }));
  const events = [
    { time: new Date(1 * HOUR), height: 9, type: 'high' as const },
    { time: new Date(5 * HOUR), height: 0, type: 'low' as const },
  ];

  assert.deepEqual(
    mergeCurvePoints(series, events, 0, 4 * HOUR).map(point => point.h),
    [0, 9, 2, 4],
  );
});

test('getHeightAxis ticks from below the lowest point to above the highest', () => {
  const points = [
    { t: 0, h: 0.4 },
    { t: 1, h: 3.2 },
  ];

  assert.deepEqual(getHeightAxis(points), { yMin: 0, yMax: 4, decimals: 0, yTicks: [0, 1, 2, 3, 4] });
});

test('getDaylight clamps the band to the day and only draws edges inside it', () => {
  const sun = { sunrise: new Date(-2 * HOUR), sunset: new Date(20 * HOUR), daylightMinutes: 1320 };

  assert.deepEqual(getDaylight(sun, 0, 24 * HOUR, getX), { dayBand: { x0: 0, x1: 20 }, dayEdges: [20] });
  assert.deepEqual(getDaylight({ ...sun, alwaysUp: true }, 0, 24 * HOUR, getX), {
    dayBand: { x0: 0, x1: 24 },
    dayEdges: [],
  });
  assert.deepEqual(
    getDaylight({ ...sun, sunrise: new Date(0) }, 0, 24 * HOUR, getX).dayEdges,
    [20],
    'no edge on the frame',
  );
  assert.deepEqual(getDaylight(undefined, 0, 24 * HOUR, getX), { dayBand: null, dayEdges: [] });
});

test('sampleCurveAt interpolates between the points either side and reports the trend', () => {
  const points = [
    { t: 0, h: 1 },
    { t: 10, h: 3 },
    { t: 20, h: 2 },
  ];

  assert.deepEqual(sampleCurveAt(points, 5), { h: 2, rising: true });
  assert.deepEqual(sampleCurveAt(points, 15), { h: 2.5, rising: false });
  assert.deepEqual(sampleCurveAt(points, 10), { h: 3, rising: true });
  assert.deepEqual(sampleCurveAt(points, 30), { h: 2, rising: false }, 'past the end holds the last level');
  assert.equal(
    sampleCurveAt(
      [
        { t: 0, h: 1 },
        { t: 10, h: 1 },
      ],
      5,
    ).rising,
    true,
    'a slack stretch counts as rising',
  );
});
