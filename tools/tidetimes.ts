// Reference high/low waters from tidetimes.org.uk (UKHO-derived), shared by
// verify-tidetimes.ts and calibrate-shift.ts. Pages are cached in tools/.cache.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { ymdAddDays, ymdInUk } from '../apps/mobile/lib/datetime';
import type { TideEvent, TideEventType } from '../apps/mobile/lib/tides';

// Our station id -> tidetimes slug. Port Ellen isn't on tidetimes; its nearest
// port there is Port Askaig, in the Sound of Islay, which has a different tide.
export const SLUGS: Record<string, string | null> = {
  millport: 'millport',
  portpatrick: 'portpatrick',
  oban: 'oban',
  tobermory: 'tobermory',
  'port-ellen': null,
  stornoway: 'stornoway',
  ullapool: 'ullapool',
  kinlochbervie: 'loch-bervie',
  lerwick: 'lerwick',
  wick: 'wick',
  aberdeen: 'aberdeen',
  leith: 'leith',
  mallaig: 'mallaig',
  portree: 'portree',
  uig: 'loch-snizort-uig-bay',
  rothesay: 'rothesay-bay',
  brodick: 'brodick-bay',
  'tarbert-loch-fyne': 'east-loch-tarbert',
  campbeltown: 'campbeltown',
  connel: 'connel',
  easdale: 'seil-sound',
  ardfern: 'loch-beag',
  plockton: 'plockton',
  achiltibuie: 'tanera-mor',
  lochinver: 'loch-inver',
  'tarbert-harris': 'e-loch-tarbert',
  lochmaddy: 'loch-maddy',
  castlebay: 'castle-bay',
  'north-berwick': 'fidra',
  dunbar: 'dunbar',
  anstruther: 'anstruther-easter',
  lossiemouth: 'lossiemouth',
  stromness: 'stromness',
  kirkwall: 'kirkwall',
  scalloway: 'scalloway',
  sumburgh: 'sumburgh-grutness-voe',
  'mid-yell': 'mid-yell',
};

const CACHE = path.join(import.meta.dirname, '.cache', 'tidetimes');
const ROW =
  /<tr class="(vis\d)">\s*<td class="tal">(High|Low)<\/td>\s*<td class="tac"><span>(\d\d):(\d\d)<\/span><\/td>\s*<td class="tar">([\d.]+)m/g;

export interface RefEvent {
  type: TideEventType;
  time: Date;
  height: number;
}

// How far ahead the site publishes dated pages; skip fetching beyond it.
const PUBLISHED_AHEAD_DAYS = 7;

const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));

const ORDINAL_RULES = new Intl.PluralRules('en-GB', { type: 'ordinal' });
const ORDINAL_SUFFIXES = new Map([
  ['one', 'st'],
  ['two', 'nd'],
  ['few', 'rd'],
]);

/** "1st December 2025", as the page title words the date it is for. */
function titleDate(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  const ord = ORDINAL_SUFFIXES.get(ORDINAL_RULES.select(d)) ?? 'th';
  const month = new Date(Date.UTC(y, m - 1, 1)).toLocaleString('en-GB', {
    month: 'long',
    timeZone: 'UTC',
  });
  return `${d}${ord} ${month} ${y}`;
}

/**
 * The UK day's reference events, from the cache or the site, or `null` if the
 * site doesn't publish that day. Past about a week ahead it silently serves
 * today's page instead, so a fetched page only counts, and is only cached, if
 * its title names the date (today's own page is undated).
 */
export async function reference(slug: string, ymd: string): Promise<RefEvent[] | null> {
  mkdirSync(CACHE, { recursive: true });
  const file = path.join(CACHE, `${slug}-${ymd}.html`);
  let html: string;
  if (existsSync(file)) {
    html = readFileSync(file, 'utf8');
  } else if (ymd > ymdAddDays(ymdInUk(new Date()), PUBLISHED_AHEAD_DAYS)) {
    return null;
  } else {
    const url = `https://www.tidetimes.org.uk/${slug}-tide-times-${ymd.replaceAll('-', '')}`;
    const res = await fetch(url, { headers: { 'User-Agent': 'scottish-tides verify script' } });
    if (!res.ok) {
      throw new Error(`${url}: HTTP ${res.status}`);
    }
    html = await res.text();
    await sleep(1000);
    const title = html.match(/<title>([^<]*)/)?.[1] ?? '';
    if (!title.includes(` for ${titleDate(ymd)} `) && ymd !== ymdInUk(new Date())) {
      return null;
    }
    writeFileSync(file, html);
  }
  const rows = [...html.matchAll(ROW)];
  // In BST the page lists the day twice: vis2 in BST, and vis0 in GMT for the GMT
  // date (so a 23:xx row is that evening, not the night before). Otherwise only
  // vis2, already GMT.
  const cls = rows.some(r => r[1] === 'vis0') ? 'vis0' : 'vis2';
  const [y, m, d] = ymd.split('-').map(Number);

  return rows
    .filter(r => r[1] === cls)
    .map(r => ({
      type: r[2] === 'High' ? 'high' : 'low',
      time: new Date(Date.UTC(y, m - 1, d, Number(r[3]), Number(r[4]))),
      height: Number(r[5]),
    }));
}

export const mean = (xs: number[]) => xs.reduce((sum, x) => sum + x, 0) / xs.length;

export const median = (xs: number[]) => {
  const s = xs.toSorted((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** List Days: every `step`th day from `from`, `days` days long. */
export const listDays = (from: string, days: number, step: number) =>
  Array.from({ length: Math.ceil(days / step) }, (_, offset) => ymdAddDays(from, offset * step));

/** The nearest event of `r`'s type, and how many minutes after `r` it is. */
export function nearestSameType<E extends RefEvent | TideEvent>(
  r: RefEvent,
  events: E[],
): { e: E; d: number } | undefined {
  return events
    .filter(e => e.type === r.type)
    .map(e => ({ e, d: (e.time.getTime() - r.time.getTime()) / 60_000 }))
    .toSorted((a, b) => Math.abs(a.d) - Math.abs(b.d))[0];
}
