// The tide chart's numbers, apart from its pixels: the plotted points, the height
// axis, the daylight band and the level at any moment.

import type { SunTimes } from '@/lib/astronomy';
import { getAt } from '@/lib/get-at';
import type { TideEvent } from '@/lib/tides';

type CurvePoint = { t: number; h: number };

type HeightAxis = { yMin: number; yMax: number; decimals: number; yTicks: number[] };

export type Daylight = { dayBand: { x0: number; x1: number } | null; dayEdges: number[] };

export type CurveSample = { h: number; rising: boolean };

const NO_DAYLIGHT: Daylight = { dayBand: null, dayEdges: [] };

const pickStepMultiple = (fraction: number): number => {
  if (fraction < 1.5) {
    return 1;
  }
  if (fraction < 3) {
    return 2;
  }
  if (fraction < 7) {
    return 5;
  }

  return 10;
};

/** Get Nice Step: an axis step of 1, 2 or 5 × 10ⁿ close to the requested size. */
export const getNiceStep = (raw: number): number => {
  const power = 10 ** Math.floor(Math.log10(raw));

  return pickStepMultiple(raw / power) * power;
};

/**
 * Merge Curve Points
 *
 * The sampled series with the exact high and low waters merged in, so the drawn line passes through each marker.
 **/
export const mergeCurvePoints = (
  series: readonly { time: Date; height: number }[],
  events: readonly TideEvent[],
  t0: number,
  t1: number,
): CurvePoint[] =>
  [
    ...series.map(sample => ({ t: sample.time.getTime(), h: sample.height })),
    ...events.map(event => ({ t: event.time.getTime(), h: event.height })),
  ]
    .filter(point => point.t >= t0 && point.t <= t1)
    // sort, not toSorted - Hermes doesn't have it
    .sort((a, b) => a.t - b.t);

// added up a step at a time: yMin + n * step rounds differently at the top tick
const listHeightTicks = (yMin: number, yMax: number, step: number): number[] => {
  const ticks: number[] = [];
  for (let tick = yMin; tick <= yMax + 1e-9; tick += step) {
    ticks.push(Number(tick.toFixed(4)));
  }

  return ticks;
};

/** Get Height Axis: tick heights on a nice step around the data range. */
export const getHeightAxis = (points: readonly CurvePoint[]): HeightAxis => {
  const heights = points.map(point => point.h);
  const dataMin = Math.min(...heights);
  const dataMax = Math.max(...heights);
  const step = getNiceStep(Math.max((dataMax - dataMin) / 4, 0.1));
  const yMin = Math.floor(dataMin / step) * step;
  const yMax = Math.ceil(dataMax / step) * step;

  return { yMin, yMax, decimals: step < 1 ? 1 : 0, yTicks: listHeightTicks(yMin, yMax, step) };
};

/**
 * Get Daylight
 *
 * The band where the sun is up, clamped to the plotted day, plus the sunrise and sunset lines that fall inside it.
 **/
export const getDaylight = (sun: SunTimes | undefined, t0: number, t1: number, x: (t: number) => number): Daylight => {
  if (!sun) {
    return NO_DAYLIGHT;
  }
  if (sun.alwaysUp) {
    return { dayBand: { x0: x(t0), x1: x(t1) }, dayEdges: [] };
  }
  if (!sun.sunrise || !sun.sunset) {
    return NO_DAYLIGHT;
  }

  const sunrise = sun.sunrise.getTime();
  const sunset = sun.sunset.getTime();
  const bandStart = Math.max(sunrise, t0);
  const bandEnd = Math.min(sunset, t1);
  const hasBand = bandEnd > bandStart;
  if (!hasBand) {
    return NO_DAYLIGHT;
  }

  const edges = [sunrise, sunset].filter(edge => edge > t0 && edge < t1);

  return { dayBand: { x0: x(bandStart), x1: x(bandEnd) }, dayEdges: edges.map(edge => x(edge)) };
};

/** Sample Curve At: the height and trend at any time, interpolated between the points either side. */
export const sampleCurveAt = (points: readonly CurvePoint[], time: number): CurveSample => {
  const segment = points
    .slice(1)
    .map((after, offset) => ({ before: getAt(points, offset), after }))
    .find(({ after }) => after.t >= time);
  if (!segment) {
    return { h: getAt(points, -1).h, rising: false };
  }

  const { before, after } = segment;
  const fraction = (time - before.t) / (after.t - before.t || 1);

  return { h: before.h + fraction * (after.h - before.h), rising: after.h >= before.h };
};
