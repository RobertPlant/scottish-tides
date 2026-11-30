// Check every station's predicted high/low waters against tidetimes.org.uk
// (UKHO-derived predictions), so a refit of the constituents or a recalibrated
// secondary-port shift can be re-checked against an independent source.
//
// Run from apps/mobile (where tsx is installed):
//   cd apps/mobile && node --import tsx ../../tools/verify-tidetimes.ts
//   ... verify-tidetimes.ts --station oban --days 365 --step 1
//
// Options: --from YYYY-MM-DD (default: a year ago), --days N (365), --step N
// (every Nth day, 7), --station ID (all). Pages are cached in tools/.cache, so
// re-runs only fetch what's missing; fetches are spaced a second apart.
// Exits non-zero if any station is outside the limits below.

import { parseArgs } from 'node:util';

import { ukDayStartFromYmd, ymdAddDays, ymdInUk } from '../apps/mobile/lib/datetime';
import { type Station, STATIONS } from '../apps/mobile/lib/stations';
import { predictExtrema } from '../apps/mobile/lib/tides';
import { listDays, mean, median, nearestSameType, type RefEvent, reference, SLUGS } from './tidetimes';

type Match = { dt: number; dh: number };

type StationCheck = { matched: Match[]; unmatched: number; unpublished: number };

// Pass limits on the median and mean absolute errors. Half of Oban's events land
// within ~6 min of tidetimes after calibration; its reference's own Oban-Tobermory
// difference wanders by ±5 min and ±0.07 m, so much tighter isn't achievable.
const LIMITS = { medianMin: 10, meanAbsMin: 15, medianM: 0.15, meanAbsM: 0.15 };
// A reference event with no prediction of the same type within this is unmatched.
const MATCH_WINDOW_MIN = 90;

const parseOptions = () =>
  parseArgs({
    options: {
      from: { type: 'string', default: ymdAddDays(ymdInUk(new Date()), -365) },
      days: { type: 'string', default: '365' },
      step: { type: 'string', default: '7' },
      station: { type: 'string' },
    },
  }).values;

const loadReferenceDay = async (slug: string, ymd: string) => {
  const refs = await reference(slug, ymd);

  return { ymd, refs };
};

const isMatch = (match: Match | null): match is Match => match !== null;

const matchDay = (station: Station, ymd: string, refs: RefEvent[]): (Match | null)[] => {
  const ours = predictExtrema(
    station.data,
    ukDayStartFromYmd(ymdAddDays(ymd, -1)),
    ukDayStartFromYmd(ymdAddDays(ymd, 2)),
    station.shift,
  );

  return refs.map(ref => {
    const near = nearestSameType(ref, ours);
    const isNear = near !== undefined && Math.abs(near.d) <= MATCH_WINDOW_MIN;

    return isNear ? { dt: near.d, dh: near.e.height - ref.height } : null;
  });
};

const checkStation = async (station: Station, slug: string, days: string[]): Promise<StationCheck> => {
  const loaded = await Array.fromAsync(days, ymd => loadReferenceDay(slug, ymd));
  const matches = loaded.flatMap(day => (day.refs ? matchDay(station, day.ymd, day.refs) : []));
  const matched = matches.filter(isMatch);

  return {
    matched,
    unmatched: matches.length - matched.length,
    unpublished: loaded.filter(day => !day.refs).length,
  };
};

const getErrors = (matched: Match[]) => {
  const dt = matched.map(match => match.dt);
  const dh = matched.map(match => match.dh);
  const sortedAbsMin = dt.map(Math.abs).toSorted((a, b) => a - b);

  return {
    medianMin: median(dt),
    meanAbsMin: mean(dt.map(Math.abs)),
    p90: sortedAbsMin[Math.floor(sortedAbsMin.length * 0.9)],
    medianM: median(dh),
    meanAbsM: mean(dh.map(Math.abs)),
  };
};

const isWithinLimits = (errors: ReturnType<typeof getErrors>) =>
  Math.abs(errors.medianMin) <= LIMITS.medianMin &&
  errors.meanAbsMin <= LIMITS.meanAbsMin &&
  Math.abs(errors.medianM) <= LIMITS.medianM &&
  errors.meanAbsM <= LIMITS.meanAbsM;

const formatRow = (station: Station, check: StationCheck, errors: ReturnType<typeof getErrors>, isOk: boolean) =>
  `${station.id.padEnd(13)}${String(check.matched.length).padStart(4)}${String(check.unmatched).padStart(11)}` +
  `${errors.medianMin.toFixed(1).padStart(12)}${errors.meanAbsMin.toFixed(1).padStart(10)}${errors.p90.toFixed(0).padStart(9)}` +
  `${errors.medianM.toFixed(2).padStart(12)}${errors.meanAbsM.toFixed(2).padStart(10)}  ${isOk ? 'ok' : 'FAIL'}` +
  (check.unpublished ? `  (${check.unpublished} days not on tidetimes yet)` : '');

// prints its row and says whether the station passed; a station not on tidetimes passes
const verifyStation = async (station: Station, days: string[]): Promise<boolean> => {
  const slug = SLUGS[station.id];
  if (!slug) {
    console.log(`${station.id.padEnd(13)}  not on tidetimes, skipped`);
    return true;
  }

  const check = await checkStation(station, slug, days);
  const errors = getErrors(check.matched);
  const isOk = isWithinLimits(errors);
  console.log(formatRow(station, check, errors, isOk));

  return isOk;
};

const main = async () => {
  const options = parseOptions();
  const days = listDays(options.from, Number(options.days), Number(options.step));
  const stations = STATIONS.filter(station => !options.station || station.id === options.station);

  console.log(
    `${days.length} days from ${days[0]}; limits: median/mean |Δt| ${LIMITS.medianMin}/${LIMITS.meanAbsMin} min, median/mean |Δh| ${LIMITS.medianM}/${LIMITS.meanAbsM} m\n`,
  );
  console.log('station        n  unmatched   Δt median  mean|Δt|  p90|Δt|   Δh median  mean|Δh|');
  const passed = await Array.fromAsync(stations, station => verifyStation(station, days));
  console.log('\nΔ = ours − tidetimes: negative Δt is early, positive Δh is too high.');
  process.exitCode = passed.every(Boolean) ? 0 : 1;
};

void main();
