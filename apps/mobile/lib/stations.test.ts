import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getDayRange, ukDayStartFromYmd, ukEndOfDay, ymdInUk } from './datetime';
import { listMatchingStations, STATIONS } from './stations';
import { getHeightMap, getMapCrossing, getTurnGap, type StationData } from './tides';

const listNames = (query: string) => listMatchingStations(STATIONS, query).map(station => station.name);

test('listMatchingStations: matches name, subtitle and region, ignoring case and spaces', () => {
  assert.deepEqual(listNames('  OBAN '), ['Oban']);
  assert.deepEqual(listNames('skye'), ['Portree', 'Uig']);
  assert.ok(listNames('clyde').includes('Campbeltown'), 'region matches');
});

test('listMatchingStations: an empty query keeps every station, a miss keeps none', () => {
  assert.equal(listNames('').length, STATIONS.length);
  assert.deepEqual(listNames('atlantis'), []);
});

test('every split height map crosses between its base port turns, so each turn is labelled on the curve', () => {
  const { minYmd, maxYmd } = getDayRange(ymdInUk(new Date()));
  const from = ukDayStartFromYmd(minYmd);
  const to = ukEndOfDay(ukDayStartFromYmd(maxYmd));
  const gaps = new Map<StationData, { maxLow: number; minHigh: number }>();
  const split = STATIONS.flatMap(station => {
    const crossing = station.shift
      ? getMapCrossing(getHeightMap(station.shift, 'high'), getHeightMap(station.shift, 'low'))
      : undefined;
    return crossing === undefined ? [] : [{ station, crossing }];
  });

  const misses = split.flatMap(({ station, crossing }) => {
    // filled as it goes: Ullapool's 11 years of turns take ~1 s, so once per base port
    const gap = gaps.get(station.data) ?? getTurnGap(station.data, from, to);
    gaps.set(station.data, gap);
    const isInGap = crossing > gap.maxLow && crossing < gap.minHigh;
    return isInGap
      ? []
      : [
          `${station.name}: crosses at ${crossing.toFixed(3)} m, not in ${gap.maxLow.toFixed(3)} to ${gap.minHigh.toFixed(3)} m`,
        ];
  });

  assert.ok(split.length > 0, 'some secondary ports have a split map');
  assert.deepEqual(misses, []);
});
