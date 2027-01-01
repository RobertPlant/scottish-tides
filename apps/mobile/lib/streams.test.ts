// Tidal-stream estimates: gate races (slack near ref HW/LW, sinusoid between)
// Deterministic for a fixed day.

import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ukDayStartFromYmd, ukEndOfDay, ymdAddDays } from './datetime';
import { getAt } from './get-at';
import { stationById } from './stations';
import { getReferenceStation, predictStreamDay, RACES, raceById } from './streams';
import { predictExtrema } from './tides';

interface Turn {
  /** Minutes after the reference HW or LW that the stream turns. */
  minutes: number;
  /** The stream that starts running then. */
  stream: string;
}

interface RaceTurns {
  raceId: string;
  stationId: string;
  afterHigh: Turn;
  afterLow: Turn;
}

const DAY = ukDayStartFromYmd('2026-07-14');
const MINUTE_MS = 60_000;
const PAD_MS = 12 * 60 * MINUTE_MS;
// written out rather than read from RACES, so a slip in a race's numbers turns these red
const RACE_TURNS: RaceTurns[] = [
  {
    raceId: 'pentland-firth',
    stationId: 'aberdeen',
    afterHigh: { minutes: -65, stream: 'W-going' },
    afterLow: { minutes: -72, stream: 'E-going' },
  },
  {
    raceId: 'corryvreckan',
    stationId: 'oban',
    afterHigh: { minutes: -140, stream: 'E-going' },
    afterLow: { minutes: -137, stream: 'W-going' },
  },
  {
    raceId: 'grey-dogs',
    stationId: 'oban',
    afterHigh: { minutes: -135, stream: 'E-going' },
    afterLow: { minutes: -127, stream: 'W-going' },
  },
  {
    raceId: 'falls-of-lora',
    stationId: 'oban',
    afterHigh: { minutes: 130, stream: 'Out-flowing (the falls)' },
    afterLow: { minutes: 170, stream: 'In-flowing (flood)' },
  },
  {
    raceId: 'dorus-mor',
    stationId: 'oban',
    afterHigh: { minutes: -135, stream: 'SE-going (ebb)' },
    afterLow: { minutes: -165, stream: 'NW-going (flood)' },
  },
  {
    raceId: 'sound-of-islay',
    stationId: 'oban',
    afterHigh: { minutes: -100, stream: 'S-going (ebb)' },
    afterLow: { minutes: -97, stream: 'N-going (flood)' },
  },
  {
    raceId: 'cuan-sound',
    stationId: 'oban',
    afterHigh: { minutes: -120, stream: 'E-going (S stream)' },
    afterLow: { minutes: -117, stream: 'W-going (N stream)' },
  },
  {
    raceId: 'sound-of-luing',
    stationId: 'oban',
    afterHigh: { minutes: -115, stream: 'S-going (ebb)' },
    afterLow: { minutes: -107, stream: 'N-going (flood)' },
  },
  {
    raceId: 'kyle-rhea',
    stationId: 'ullapool',
    afterHigh: { minutes: 0, stream: 'S-going (ebb)' },
    afterLow: { minutes: 0, stream: 'N-going (flood)' },
  },
  {
    raceId: 'hoy-sound',
    stationId: 'stromness',
    afterHigh: { minutes: 29, stream: 'W-going (ebb)' },
    afterLow: { minutes: 57, stream: 'E-going (flood)' },
  },
  {
    raceId: 'sound-of-mull',
    stationId: 'oban',
    afterHigh: { minutes: 25, stream: 'S-going (ebb)' },
    afterLow: { minutes: 23, stream: 'N-going (flood)' },
  },
];

/** The day's stream turns for a race, worked out from its reference port's tides. */
const listDayTurns = (raceTurns: RaceTurns): { time: Date; stream: string }[] => {
  const station = stationById(raceTurns.stationId);
  assert.ok(station);
  const dayEnd = ukEndOfDay(DAY);
  const from = new Date(DAY.getTime() - PAD_MS);
  const to = new Date(dayEnd.getTime() + PAD_MS);

  return predictExtrema(station.data, from, to, station.shift)
    .map(event => {
      const turn = event.type === 'high' ? raceTurns.afterHigh : raceTurns.afterLow;
      return { time: new Date(event.time.getTime() + turn.minutes * MINUTE_MS), stream: turn.stream };
    })
    .filter(turn => turn.time >= DAY && turn.time <= dayEnd);
};

test('every race has a reference station', () => {
  for (const race of RACES) {
    assert.ok(getReferenceStation(race), race.id);
  }
});

test('raceById finds races and misses unknowns', () => {
  assert.equal(raceById('pentland-firth')?.name, 'Pentland Firth');
  assert.equal(raceById('nope'), undefined);
});

test('gate race: peak scales between neap and spring by the day fraction', () => {
  const race = raceById('pentland-firth');
  assert.ok(race);
  const day = predictStreamDay(race, DAY);

  assert.ok(day.springNeapFraction >= 0 && day.springNeapFraction <= 1);
  // peakRate is exactly neap + fraction·(spring − neap).
  const expected = race.neapPeakKn + day.springNeapFraction * (race.springPeakKn - race.neapPeakKn);
  assert.ok(Math.abs(day.peakRate - expected) < 1e-9);
  assert.ok(day.peakRate >= race.neapPeakKn && day.peakRate <= race.springPeakKn);
});

test('gate race: samples cover the day and never exceed the peak', () => {
  const race = raceById('corryvreckan');
  assert.ok(race);
  const day = predictStreamDay(race, DAY);

  assert.equal(day.samples.length, 97); // 24h at 15-min steps, inclusive
  for (const s of day.samples) {
    assert.ok(Math.abs(s.rate) <= day.peakRate + 1e-9);
  }
  // slacks are chronological.
  for (const [offset, slack] of day.slacks.slice(1).entries()) {
    assert.ok(slack.getTime() >= getAt(day.slacks, offset).getTime());
  }
});

test('gate race: peaks are signed and named consistently', () => {
  const race = raceById('corryvreckan');
  assert.ok(race);
  const day = predictStreamDay(race, DAY);

  assert.ok(day.peaks.length >= 1);
  for (const p of day.peaks) {
    assert.equal(p.dirName, p.rate > 0 ? race.floodName : race.ebbName);
  }
});

for (const raceTurns of RACE_TURNS) {
  test(`${raceTurns.raceId}: slack falls at the turns its source gives`, () => {
    const race = raceById(raceTurns.raceId);
    assert.ok(race);
    const day = predictStreamDay(race, DAY);
    const turns = listDayTurns(raceTurns);

    assert.ok(turns.length >= 3);
    assert.deepEqual(
      day.slacks.map(slack => slack.toISOString()),
      turns.map(turn => turn.time.toISOString()),
    );
  });

  test(`${raceTurns.raceId}: each turn starts the stream its source names, flood running positive`, () => {
    const race = raceById(raceTurns.raceId);
    assert.ok(race);
    const day = predictStreamDay(race, DAY);
    const checked = listDayTurns(raceTurns).flatMap(turn => {
      const sample = day.samples.find(candidate => candidate.time.getTime() > turn.time.getTime() + 30 * MINUTE_MS);
      return sample ? [{ turn, sample }] : [];
    });

    assert.ok(checked.length >= 3);
    for (const { turn, sample } of checked) {
      const running: string = sample.rate > 0 ? race.floodName : race.ebbName;
      assert.equal(running, turn.stream, `${turn.time.toISOString()} rate ${sample.rate}`);
    }
  });
}

test('Falls of Lora: peaks run flood, ebb, flood across midnight with no day-edge copies', () => {
  const race = raceById('falls-of-lora');
  assert.ok(race);

  const ymds = Array.from({ length: 60 }, (_, offset) => ymdAddDays('2026-01-01', offset));
  const peaks = ymds.flatMap(ymd => predictStreamDay(race, ukDayStartFromYmd(ymd)).peaks);
  const repeats = peaks.slice(1).filter((peak, index) => Math.sign(peak.rate) === Math.sign(getAt(peaks, index).rate));

  assert.deepEqual(
    repeats.map(peak => peak.time.toISOString()),
    [],
  );
});
