// Tidal STREAMS for the well-known races - an estimate, not an atlas.
//
// IMPORTANT: this is a planning aid, NOT a tidal stream atlas. The model is
// deliberately simple and uses *published* peak rates (common knowledge, not
// Admiralty's copyrighted tables):
//   - a race goes slack near the reference port's HW/LW (± an offset),
//   - the rate follows a sinusoid between slacks (the "50/90" idea),
//   - the peak scales between the race's neap and spring figures by the day's
//     spring/neap fraction (from the tide engine).
// Slack timing and direction are approximate - verify against the pilot/atlas.
// These races (Corryvreckan, Pentland Firth) can kill.

import { ukEndOfDay } from '@/lib/datetime';
import { getAt } from '@/lib/get-at';
import { type Station, stationById } from '@/lib/stations';
import { classifyDay } from '@/lib/tide-day';
import { predictExtrema } from '@/lib/tides';

/** A strait that goes slack near the reference port's HW and LW. */
export interface Race {
  id: string;
  name: string;
  area: string;
  lat: number;
  lon: number;
  /** Bundled station whose tide drives the streams. */
  referenceStationId: string;
  /** Slack near the reference HW / LW, offset in minutes (approx). */
  slackAtHwOffsetMin: number;
  slackAtLwOffsetMin: number;
  /** True if the "flood" runs during the rising tide (LW→HW) at the reference. */
  floodFromLwToHw: boolean;
  floodName: string;
  ebbName: string;
  springPeakKn: number;
  neapPeakKn: number;
  /** Race-specific hazard note. */
  warning: string;
  source: string;
}

export const RACES: [Race, ...Race[]] = [
  {
    id: 'pentland-firth',
    name: 'Pentland Firth',
    area: 'Caithness to Orkney',
    lat: 58.7041,
    lon: -3.1125,
    referenceStationId: 'aberdeen',
    slackAtHwOffsetMin: -65,
    slackAtLwOffsetMin: -72,
    floodFromLwToHw: false,
    floodName: 'W-going',
    ebbName: 'E-going',
    springPeakKn: 9,
    neapPeakKn: 4.5,
    warning:
      'One of the most dangerous tidal passages in Britain. Overfalls (the Merry Men of Mey, Swelkie) build huge seas against wind. Transit only at slack with a firm escape plan.',
    source:
      'Slack ≈ HW Aberdeen −1:05 (W-going begins) / +5:00 (E-going begins), from published figures. Pilots give HW Dover (E-going −4:50 to −5:30, W-going +0:30 to +1:20), which moves ±30 min against Aberdeen. 5 to 9 kn springs in the channel, 16 kn reported by the Skerries; neap rate a guess.',
  },
  {
    id: 'corryvreckan',
    name: 'Gulf of Corryvreckan',
    area: 'Jura to Scarba',
    lat: 56.1546,
    lon: -5.7206,
    referenceStationId: 'oban',
    slackAtHwOffsetMin: -140,
    slackAtLwOffsetMin: -137,
    floodFromLwToHw: true,
    floodName: 'W-going',
    ebbName: 'E-going',
    springPeakKn: 8.5,
    neapPeakKn: 6.5,
    warning:
      'The whirlpool. Never go through on the W-going stream against a westerly wind or swell, and swell left over from a blow counts even in a calm. The overfall can stand 4 m high in calm weather and twice that in a heavy westerly swell, with more overfalls for about 5 miles west. Both streams reach full strength within two hours, sooner than the curve here. Slack lasts about 15 min at springs, an hour at neaps, and comes much earlier after long, strong westerlies. Expert only.',
    source:
      'W-going begins HW Oban +4:10, E-going HW Oban −2:10, 8.5 kn springs and 6.5 kn neaps, from published figures. Slack taken ~10 min before each turn; the W-going one is stored against LW, a mean 6:17 after HW Oban.',
  },
  {
    id: 'grey-dogs',
    name: "Grey Dogs (Bealach a' Choin Ghlais)",
    area: 'Scarba to Lunga',
    lat: 56.2008,
    lon: -5.6944,
    referenceStationId: 'oban',
    slackAtHwOffsetMin: -135,
    slackAtLwOffsetMin: -127,
    floodFromLwToHw: true,
    floodName: 'W-going',
    ebbName: 'E-going',
    springPeakKn: 8.5,
    neapPeakKn: 6.5,
    warning:
      'A narrow, fierce gap with standing waves in the fairway near peak flow. The turn can come up to an hour either side of the time here, and slack lasts about 15 min at springs, an hour at neaps. Away from slack the eddies make a boat very hard to control, and the E-going stream sets onto the islets. Slack only, in quiet weather.',
    source:
      'W-going begins HW Oban +4:20, E-going HW Oban −2:05, up to 8½ kn springs (Admiralty West Coast of Scotland Pilot 7.259). 6½ kn neaps, from published figures. Slack taken ~10 min before each turn, as at Corryvreckan; the W-going one is stored against LW, a mean 6:17 after HW Oban.',
  },
  {
    id: 'falls-of-lora',
    name: 'Falls of Lora',
    area: 'Connel, mouth of Loch Etive',
    lat: 56.4566,
    lon: -5.3901,
    referenceStationId: 'oban',
    slackAtHwOffsetMin: 130,
    slackAtLwOffsetMin: 170,
    floodFromLwToHw: true,
    floodName: 'In-flowing (flood)',
    ebbName: 'Out-flowing (the falls)',
    springPeakKn: 6,
    neapPeakKn: 2,
    warning:
      'A tidal rapid over a rock ledge: the falls run OUT on the ebb once the falling sea drops below Loch Etive, then IN on the flood. Strongly range-dependent: negligible on small neaps, violent on big springs. The turn can come up to 1½ hours early in strong south-westerlies or low pressure, and as late in the opposite, and some published times start the in-flow about half an hour sooner than here. Almost no slack. A drying reef just east of the bridge reaches more than halfway across from the north side, and the stream runs hard through the channel south of it.',
    source:
      "Out-flow begins HW Oban +2:10, in-flow LW Oban +2:50: the fixed offsets fallsoflora.info puts on XTide's Oban (every turn in its 2026 table). 6 kn springs is the coastal pilot's figure (fallsoflora.info has clocked 10). Neap rate unconfirmed.",
  },
  {
    id: 'dorus-mor',
    name: 'Dorus Mòr',
    area: 'Craignish, near Crinan',
    lat: 56.127,
    lon: -5.608,
    referenceStationId: 'oban',
    slackAtHwOffsetMin: -135,
    slackAtLwOffsetMin: -165,
    floodFromLwToHw: true,
    floodName: 'NW-going (flood)',
    ebbName: 'SE-going (ebb)',
    springPeakKn: 5,
    neapPeakKn: 4,
    warning:
      'Strong, with overfalls and whirlpools, heavy off the NW entrance in a strong southerly. The NW-going stream can set you towards Corryvreckan. Both streams run hardest in their first two hours, sooner than the curve here. Turns can be 45 min late at neaps, and early after long, strong westerlies. Slack lasts about 15 min at springs, an hour at neaps.',
    source:
      'NW-going begins HW Oban +3:30, SE-going HW Oban −2:15, 5 kn springs and 4 kn neaps, from published figures. +3:30 is stored against LW, a mean 6:17 after HW Oban. Ardfern Yacht Centre gives 8 kn springs. Tidelines runs about an hour later.',
  },
  {
    id: 'sound-of-islay',
    name: 'Sound of Islay',
    area: 'Islay to Jura',
    lat: 55.8526,
    lon: -6.0978,
    referenceStationId: 'oban',
    slackAtHwOffsetMin: -100,
    slackAtLwOffsetMin: -97,
    floodFromLwToHw: true,
    floodName: 'N-going (flood)',
    ebbName: 'S-going (ebb)',
    springPeakKn: 5,
    neapPeakKn: 2.5,
    warning:
      'A strong tidal river: go with the stream, not against it. Overfalls form at the north end on the N-going stream in a northerly, and at the south end on the S-going stream, severe with wind against tide. The stream can turn in as little as 15 minutes, with eddies close inshore.',
    source:
      'N-going begins HW Oban +4:40, S-going HW Oban −1:40 (West Coast of Scotland Pilot, 1974, as quoted on YBW; the same in Dover terms on seakayakphoto); 5 kn springs. +4:40 is stored against LW, a mean 6:17 after HW Oban. Neap rate a guess and may be low: published neaps for the races nearby are 70 to 80% of springs.',
  },
  {
    id: 'cuan-sound',
    name: 'Cuan Sound',
    area: 'Seil to Luing',
    lat: 56.27,
    lon: -5.6345,
    referenceStationId: 'oban',
    slackAtHwOffsetMin: -120,
    slackAtLwOffsetMin: -117,
    floodFromLwToHw: true,
    floodName: 'W-going (N stream)',
    ebbName: 'E-going (S stream)',
    springPeakKn: 7,
    neapPeakKn: 5,
    warning:
      'Narrow and dog-legged, with the Cleit rock mid-channel and only a very brief slack at springs; it runs at six knots within half an hour of slack. The stream peaks soon after turning, sooner than the curve here, and the rates are for the western part. Strong eddies both ways, worst around the Cleit. Going against it needs a powerful engine, and going with it can be tricky too. Turns with the wind and pressure as well as the tide.',
    source:
      'N-going (sets W) begins HW Oban +4:20, S-going (sets E) HW Oban −2:00, 7 kn springs and up to 5 kn neaps, from published figures. +4:20 is stored against LW, a mean 6:17 after HW Oban.',
  },
  {
    id: 'sound-of-luing',
    name: 'Sound of Luing',
    area: 'Luing to Scarba and Fladda',
    lat: 56.2483,
    lon: -5.6813,
    referenceStationId: 'oban',
    slackAtHwOffsetMin: -115,
    slackAtLwOffsetMin: -107,
    floodFromLwToHw: true,
    floodName: 'N-going (flood)',
    ebbName: 'S-going (ebb)',
    springPeakKn: 7,
    neapPeakKn: 5,
    warning:
      'Fastest at the north end around Fladda, with overfalls off the islets against wind and a race north of Rubha Fiola on the N-going stream. These times are for Fladda: the south end turns earlier, N-going 45 min and S-going 20 min, and runs about 3 kn at springs. Slack lasts about 15 min at springs, an hour at neaps. The tidal atlas shows ~2 kn mid-sound, far below what boats meet in the narrows.',
    source:
      'At Fladda, N-going begins HW Oban +4:30, S-going HW Oban −1:55, 7 kn springs and 5 kn neaps, from published figures. +4:30 is stored against LW, a mean 6:17 after HW Oban.',
  },
  {
    id: 'kyle-rhea',
    name: 'Kyle Rhea',
    area: 'Glenelg to Skye',
    lat: 57.2404,
    lon: -5.6567,
    referenceStationId: 'ullapool',
    slackAtHwOffsetMin: 0,
    slackAtLwOffsetMin: 0,
    floodFromLwToHw: true,
    floodName: 'N-going (flood)',
    ebbName: 'S-going (ebb)',
    springPeakKn: 8,
    neapPeakKn: 5,
    warning:
      'Strong eddies and overfalls in the narrows, worst at the north end against a northerly. Too fast to punch on springs: go with it.',
    source:
      'S-going from ≈ HW Ullapool, N-going from ≈ HW +6 (visitmyharbour); over 8 kn springs and 5 kn on neap floods (Admiralty chart 2541). Sources disagree on the N-going start: check the atlas.',
  },
  {
    id: 'hoy-sound',
    name: 'Hoy Sound',
    area: 'Stromness to Hoy',
    lat: 58.95,
    lon: -3.333,
    referenceStationId: 'stromness',
    slackAtHwOffsetMin: 29,
    slackAtLwOffsetMin: 57,
    floodFromLwToHw: true,
    floodName: 'E-going (flood)',
    ebbName: 'W-going (ebb)',
    springPeakKn: 8,
    neapPeakKn: 4,
    warning:
      'Up to 8 kn and overfalls, worst on the W-going ebb against the wind. Much calmer on the E-going flood: go through at the slack before it.',
    source:
      "E-going begins HW Dover +5:30, W-going HW Dover −1:10, up to 8 kn springs (visitmyharbour). Moved onto Stromness with tidetimes' mean gaps (Stromness HW Aberdeen −4:13, Dover HW Aberdeen −2:34), so Dover −1:39; a forum post has slack close to but not at HW/LW Stromness. Neap rate a guess.",
  },
  {
    id: 'sound-of-mull',
    name: 'Sound of Mull (Duart Point)',
    area: "Mull to Lady's Rock and Lismore",
    lat: 56.448,
    lon: -5.6315,
    referenceStationId: 'oban',
    slackAtHwOffsetMin: 25,
    slackAtLwOffsetMin: 23,
    floodFromLwToHw: true,
    floodName: 'N-going (flood)',
    ebbName: 'S-going (ebb)',
    springPeakKn: 3,
    neapPeakKn: 2,
    warning:
      "Gentler than the other races, but overfalls build at the windward end when the wind is against the tide. The rate is for the fairway between Lady's Rock and Mull. Between Lady's Rock and Lismore the S-going stream reaches 4 kn, with a strong race against the wind. Eddies and severe turbulence NW of Lismore lighthouse on the N-going stream.",
    source:
      'N-going begins HW Oban −5:45, S-going HW Oban +0:25, 3 kn springs, from published figures. −5:45 is stored against LW, a mean 6:08 before HW Oban. For the SE end only, not Rubha nan Gall. Neap rate a guess.',
  },
];

export function raceById(id: string): Race | undefined {
  return RACES.find(r => r.id === id);
}

export interface StreamSample {
  time: Date;
  /** Signed rate in knots: + = flood direction, − = ebb. */
  rate: number;
}

interface StreamPeak {
  time: Date;
  rate: number; // signed
  dirName: string;
}

interface StreamDay {
  samples: StreamSample[];
  slacks: Date[];
  peaks: StreamPeak[];
  /** 0 = neaps, 1 = springs. */
  springNeapFraction: number;
  /** Peak magnitude for the day (kn). */
  peakRate: number;
}

interface Segment {
  s0: number; // ms
  s1: number; // ms
  flood: boolean;
}

/** The bundled station whose tide drives a race. */
export function getReferenceStation(race: Race): Station {
  const ref = stationById(race.referenceStationId);
  if (!ref) {
    throw new Error(`race ${race.id} has no station ${race.referenceStationId}`);
  }

  return ref;
}

/** Stream estimate for a race over the UK civil day starting at `dayStart`. */
export function predictStreamDay(race: Race, dayStart: Date): StreamDay {
  const ref = getReferenceStation(race);
  const { fraction } = classifyDay(ref, dayStart).cls;

  const from = new Date(dayStart.getTime() - 9 * 3600_000);
  const to = new Date(dayStart.getTime() + 33 * 3600_000);
  const events = predictExtrema(ref.data, from, to, ref.shift);
  const peakRate = race.neapPeakKn + fraction * (race.springPeakKn - race.neapPeakKn);
  const { slackAtHwOffsetMin: hwOff, slackAtLwOffsetMin: lwOff, floodFromLwToHw } = race;

  const slacks = events
    .map(e => ({
      t: e.time.getTime() + (e.type === 'high' ? hwOff : lwOff) * 60_000,
      afterLow: e.type === 'low',
    }))
    // sort, not toSorted - Hermes doesn't have it
    .sort((a, b) => a.t - b.t);

  const segments: Segment[] = slacks.slice(1).map((end, offset) => {
    const start = getAt(slacks, offset);

    return { s0: start.t, s1: end.t, flood: start.afterLow === floodFromLwToHw }; // LW-slack starts a rising segment
  });

  const rateAt = (t: number): number => {
    for (const seg of segments) {
      if (t >= seg.s0 && t <= seg.s1) {
        const mag = peakRate * Math.sin((Math.PI * (t - seg.s0)) / (seg.s1 - seg.s0));
        return seg.flood ? mag : -mag;
      }
    }
    return 0;
  };

  const start = dayStart.getTime();
  const end = ukEndOfDay(dayStart).getTime();
  const samples: StreamSample[] = [];
  for (let t = start; t <= end; t += 15 * 60_000) {
    samples.push({ time: new Date(t), rate: rateAt(t) });
  }
  const daySlacks = slacks.filter(s => s.t >= start && s.t <= end).map(s => new Date(s.t));
  const peaks: StreamPeak[] = segments
    .map(seg => ({
      time: new Date((seg.s0 + seg.s1) / 2),
      rate: seg.flood ? peakRate : -peakRate,
      dirName: seg.flood ? race.floodName : race.ebbName,
    }))
    .filter(p => p.time.getTime() >= start && p.time.getTime() <= end);

  return { samples, slacks: daySlacks, peaks, springNeapFraction: fraction, peakRate };
}
