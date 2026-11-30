// Recalibrate a secondary port's shift (e.g. Oban from Tobermory) from
// tidetimes.org.uk. Only the *relationship* between the two ports is taken from
// there: each of its secondary-port high/low waters is matched to its own
// base-port one, then
//   - hw_time_min / lw_time_min = median time difference per event type, and
//   - height = height_offset_m + height_scale * base, by least squares, with
//     low waters fitted on their own into lw_height_scale / lw_height_offset_m. The two lines
//     have to cross between the base port's highest low water and lowest high water, or the
//     curve misses some turns' labels, so a fit that crosses outside is refitted through the
//     nearest edge of that gap.
// The app applies that to our gauge-fitted base port. Fitting tidetimes' Oban
// straight against our Tobermory would also absorb the gap between our gauge
// fit and UKHO's predictions (mean sea level epoch), dragging Oban onto UKHO's
// datum while Tobermory stays on the gauge's.
// Medians because a few events per year mismatch badly (flat neap turns).
//
// Run from apps/mobile (where tsx is installed):
//   cd apps/mobile && node --import tsx ../../tools/calibrate-shift.ts --station oban
//   ... --write   to update the shift JSON in place
//
// Options: --from YYYY-MM-DD and --days N (default: the 15 months tidetimes
// covers, 1 Oct 2025 – 31 Dec 2026), --step N (every Nth day, 1). Fetches go
// through tools/.cache, a second apart; a fresh 15-month run takes ~8 min.
// Then check the result with tools/verify-tidetimes.ts.

import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';

import { getDayRange, ukDayStartFromYmd, ukEndOfDay, ymdAddDays, ymdInUk } from '../apps/mobile/lib/datetime';
import { type Station, STATIONS } from '../apps/mobile/lib/stations';
import { getHeightMap, getMapCrossing, getTurnGap, type Shift, type TideEventType } from '../apps/mobile/lib/tides';
import { listDays, mean, median, nearestSameType, type RefEvent, reference, SLUGS } from './tidetimes';

type Line = { scale: number; offset: number };
type Pair = { base: number; ref: number };

type CalibrationMatch = Pair & { type: TideEventType; minutes: number };

type SecondaryPort = { station: Station; shift: Shift; slug: string; baseSlug: string };

// Matches further than this from the current shift are a different turn of the tide (or a
// double high water), not a calibration signal.
const OUTLIER_MIN = 40;
// How far inside the base port's turn gap a refitted crossing goes, so rounding to 3 places can't push it out.
const CROSSING_MARGIN_M = 0.05;

// Least squares for ref = offset + scale * base.
const fitLine = (pairs: Pair[]): Line => {
  const meanBase = mean(pairs.map(pair => pair.base));
  const meanRef = mean(pairs.map(pair => pair.ref));
  const covariance = pairs.reduce((sum, pair) => sum + (pair.base - meanBase) * (pair.ref - meanRef), 0);
  const variance = pairs.reduce((sum, pair) => sum + (pair.base - meanBase) ** 2, 0);
  const scale = covariance / variance;

  return { scale, offset: meanRef - scale * meanBase };
};

// Least squares for both lines at once, made to meet at base height `crossing`:
// ref = level + scale * (base - crossing), a scale per event type and one shared level.
const fitLinesThrough = (highPairs: Pair[], lowPairs: Pair[], crossing: number): { hw: Line; lw: Line } => {
  const sum = (pairs: Pair[]) =>
    pairs.reduce(
      (acc, pair) => {
        const x = pair.base - crossing;
        return { n: acc.n + 1, x: acc.x + x, xx: acc.xx + x * x, r: acc.r + pair.ref, xr: acc.xr + x * pair.ref };
      },
      { n: 0, x: 0, xx: 0, r: 0, xr: 0 },
    );
  const high = sum(highPairs);
  const low = sum(lowPairs);
  const level =
    (high.r + low.r - (high.x * high.xr) / high.xx - (low.x * low.xr) / low.xx) /
    (high.n + low.n - high.x ** 2 / high.xx - low.x ** 2 / low.xx);
  const toLine = (sums: typeof high): Line => {
    const scale = (sums.xr - level * sums.x) / sums.xx;
    return { scale, offset: level - scale * crossing };
  };

  return { hw: toLine(high), lw: toLine(low) };
};

// The free fit, or one through the nearest edge of the base port's turn gap if it crosses outside it.
const fitHeightMaps = (
  highPairs: Pair[],
  lowPairs: Pair[],
  gap: { maxLow: number; minHigh: number },
): { hw: Line; lw: Line; pinnedAt?: number } => {
  const hw = fitLine(highPairs);
  const lw = fitLine(lowPairs);
  const crossing = getMapCrossing(hw, lw);
  const low = gap.maxLow + CROSSING_MARGIN_M;
  const high = gap.minHigh - CROSSING_MARGIN_M;
  const isInGap = crossing === undefined || (crossing > low && crossing < high);
  if (isInGap) {
    return { hw, lw };
  }

  const pinnedAt = Math.min(Math.max(crossing, low), high);
  return { ...fitLinesThrough(highPairs, lowPairs, pinnedAt), pinnedAt };
};

const sumAbsError = (pairs: Pair[], line: Line) =>
  pairs.reduce((sum, pair) => sum + Math.abs(line.offset + line.scale * pair.base - pair.ref), 0);

const parseOptions = () =>
  parseArgs({
    options: {
      station: { type: 'string', default: 'oban' },
      from: { type: 'string', default: '2025-10-01' },
      days: { type: 'string', default: '457' },
      step: { type: 'string', default: '1' },
      write: { type: 'boolean', default: false },
    },
  }).values;

const findSecondaryPort = (stationId: string): SecondaryPort => {
  const station = STATIONS.find(candidate => candidate.id === stationId);
  const slug = SLUGS[stationId];
  const baseSlug = SLUGS[station?.shift?.based_on?.toLowerCase() ?? ''];
  if (!station?.shift || !slug || !baseSlug) {
    throw new Error(`${stationId} isn't a secondary port with tidetimes pages for both ports`);
  }

  return { station, shift: station.shift, slug, baseSlug };
};

// The base port's neighbouring days too, for events near midnight.
const loadCalibrationDay = async (port: SecondaryPort, ymd: string) => {
  const refs = await reference(port.slug, ymd);
  const baseDays = await Array.fromAsync([-1, 0, 1], offset => reference(port.baseSlug, ymdAddDays(ymd, offset)));

  return { ymd, refs, baseDays };
};

const matchToBase = (ref: RefEvent, baseEvents: RefEvent[], shift: Shift): CalibrationMatch | null => {
  const near = nearestSameType(ref, baseEvents);
  // Centred on the current shift, so a port well over OUTLIER_MIN from its base still matches.
  const expected = ref.type === 'high' ? shift.hw_time_min : shift.lw_time_min;
  const isOutlier = !near || Math.abs(-near.d - expected) > OUTLIER_MIN;
  if (isOutlier) {
    return null;
  }

  // Shift minutes are reference − base, so the sign flips from `d`.
  return { type: ref.type, minutes: -near.d, base: near.e.height, ref: ref.height };
};

const collectMatches = async (port: SecondaryPort, days: string[]) => {
  const loaded = await Array.fromAsync(days, ymd => loadCalibrationDay(port, ymd));
  const usable = loaded.flatMap(day => (day.refs && day.baseDays[1] ? [{ ...day, refs: day.refs }] : []));
  const matches = usable.flatMap(day =>
    day.refs.map(ref =>
      matchToBase(
        ref,
        day.baseDays.flatMap(baseDay => baseDay ?? []),
        port.shift,
      ),
    ),
  );
  const matched = matches.filter(match => match !== null);

  return {
    used: usable.map(day => day.ymd),
    high: matched.filter(match => match.type === 'high').map(match => match.minutes),
    low: matched.filter(match => match.type === 'low').map(match => match.minutes),
    pairs: matched,
    dropped: matches.length - matched.length,
  };
};

const fitShift = (station: Station, pairs: CalibrationMatch[], high: number[], low: number[]) => {
  const highPairs = pairs.filter(pair => pair.type === 'high');
  const lowPairs = pairs.filter(pair => pair.type === 'low');
  const { minYmd, maxYmd } = getDayRange(ymdInUk(new Date()));
  const gap = getTurnGap(station.data, ukDayStartFromYmd(minYmd), ukEndOfDay(ukDayStartFromYmd(maxYmd)));
  const { hw, lw, pinnedAt } = fitHeightMaps(highPairs, lowPairs, gap);
  const fit = {
    hw_time_min: Math.round(median(high)),
    lw_time_min: Math.round(median(low)),
    height_scale: Number(hw.scale.toFixed(3)),
    height_offset_m: Number(hw.offset.toFixed(3)),
    lw_height_scale: Number(lw.scale.toFixed(3)),
    lw_height_offset_m: Number(lw.offset.toFixed(3)),
  };

  return { fit, hw, lw, pinnedAt, gap, highPairs, lowPairs };
};

const getTimeError = (minutes: number[], shiftMin: number) =>
  minutes.reduce((sum, minute) => sum + Math.abs(minute - shiftMin), 0) / minutes.length;

const printPinnedNote = (port: SecondaryPort, fitted: ReturnType<typeof fitShift>) => {
  if (fitted.pinnedAt === undefined) {
    return;
  }

  const free = getMapCrossing(fitLine(fitted.highPairs), fitLine(fitted.lowPairs))?.toFixed(3);
  const { maxLow, minHigh } = fitted.gap;
  console.log(
    `HW and LW maps crossed at ${free} m, outside ${port.shift.based_on}'s turns (${maxLow.toFixed(3)} to ${minHigh.toFixed(3)} m): refitted through ${fitted.pinnedAt.toFixed(3)} m\n`,
  );
};

const printReport = (
  port: SecondaryPort,
  matches: Awaited<ReturnType<typeof collectMatches>>,
  fitted: ReturnType<typeof fitShift>,
) => {
  const { station, shift } = port;
  const { used, high, low, dropped } = matches;
  const { fit, highPairs, lowPairs } = fitted;
  const shiftLw = getHeightMap(shift, 'low');
  const getHeightError = (hw: Line, lw: Line) =>
    (sumAbsError(highPairs, hw) + sumAbsError(lowPairs, lw)) / matches.pairs.length;

  console.log(
    `${station.name} from ${shift.based_on}, ${used.length} days ${used[0]} to ${used.at(-1)}: ${high.length} HW + ${low.length} LW matched, ${dropped} dropped (>${OUTLIER_MIN} min or unmatched)\n`,
  );
  printPinnedNote(port, fitted);
  console.log('                  current     fit');
  console.log(`hw_time_min   ${String(shift.hw_time_min).padStart(10)}${String(fit.hw_time_min).padStart(8)}`);
  console.log(`lw_time_min   ${String(shift.lw_time_min).padStart(10)}${String(fit.lw_time_min).padStart(8)}`);
  console.log(`height_scale  ${String(shift.height_scale).padStart(10)}${String(fit.height_scale).padStart(8)}`);
  console.log(`height_offset ${String(shift.height_offset_m).padStart(10)}${String(fit.height_offset_m).padStart(8)}`);
  console.log(`lw_scale      ${String(shiftLw.scale).padStart(10)}${String(fit.lw_height_scale).padStart(8)}`);
  console.log(`lw_offset     ${String(shiftLw.offset).padStart(10)}${String(fit.lw_height_offset_m).padStart(8)}`);
  console.log(
    `\nmean |error|: HW ${getTimeError(high, shift.hw_time_min).toFixed(1)} -> ${getTimeError(high, fit.hw_time_min).toFixed(1)} min, ` +
      `LW ${getTimeError(low, shift.lw_time_min).toFixed(1)} -> ${getTimeError(low, fit.lw_time_min).toFixed(1)} min, ` +
      `height ${getHeightError(getHeightMap(shift, 'high'), shiftLw).toFixed(3)} -> ${getHeightError(fitted.hw, fitted.lw).toFixed(3)} m`,
  );
};

const writeShift = (
  port: SecondaryPort,
  fit: ReturnType<typeof fitShift>['fit'],
  used: string[],
  step: string,
  events: number,
) => {
  const { station, shift } = port;
  const file = path.join(
    import.meta.dirname,
    '..',
    'apps',
    'mobile',
    'assets',
    'data',
    `${station.id.replaceAll('-', '_')}_from_${shift.based_on?.toLowerCase()}.json`,
  );
  const calibratedFrom = `tidetimes.org.uk ${station.name} vs ${shift.based_on}, ${used[0]} to ${used.at(-1)} (every ${step} day(s), ${events} events) via tools/calibrate-shift.ts`;
  const stored = JSON.parse(readFileSync(file, 'utf8'));
  const updated = { ...stored, ...fit, calibrated_from: calibratedFrom, calibrated_on: ymdInUk(new Date()) };

  writeFileSync(file, `${JSON.stringify(updated, null, 2)}\n`);
  console.log(`\nwrote ${path.relative(process.cwd(), file)}`);
};

const main = async () => {
  const options = parseOptions();
  const port = findSecondaryPort(options.station);
  const days = listDays(options.from, Number(options.days), Number(options.step));
  const matches = await collectMatches(port, days);
  const fitted = fitShift(port.station, matches.pairs, matches.high, matches.low);

  printReport(port, matches, fitted);
  if (options.write) {
    writeShift(port, fitted.fit, matches.used, options.step, matches.pairs.length);
  }
};

void main();
