// Tide model: build from fitted constituents, evaluate heights, find high/low
// water. Mirrors pytides2 tide.py `at()` and `extrema()` closely enough to match
// scripts/tides.py to < 2 min / < 0.03 m (see predict.test.ts).

import { getAt } from '../get-at';
import { astro, d2r, mod360 } from './astro';
import { type Constituent, NAME2CONST } from './constituents';

export type TideEventType = 'high' | 'low';

export interface TideEvent {
  time: Date;
  height: number;
  type: TideEventType;
}

interface ConstituentJSON {
  name: string;
  amplitude: number;
  phase: number;
}

export interface StationData {
  station: string;
  units?: string;
  datum?: string;
  timezone_obs?: string;
  default_shift?: string;
  obs_span?: string[];
  constituents: ConstituentJSON[];
}

/**
 * Secondary-port correction (e.g. Oban derived from a Tobermory fit): a time
 * offset per event type, and height = height_offset_m + height_scale * base.
 * Low waters take the lw_ pair instead when the port has one.
 */
export interface Shift {
  name: string;
  based_on?: string;
  hw_time_min: number;
  lw_time_min: number;
  height_scale: number;
  height_offset_m: number;
  lw_height_scale?: number;
  lw_height_offset_m?: number;
}

/** The height map a high or low water goes through, scale and offset. */
export const getHeightMap = (shift: Shift, type: TideEventType): { scale: number; offset: number } => {
  const { lw_height_scale: lwScale, lw_height_offset_m: lwOffset } = shift;
  const hasLowMap = lwScale !== undefined && lwOffset !== undefined;
  if (type === 'low' && hasLowMap) {
    return { scale: lwScale, offset: lwOffset };
  }

  return { scale: shift.height_scale, offset: shift.height_offset_m };
};

/** A base-port high or low water's height as the secondary port sees it. */
const shiftEventHeight = (height: number, shift: Shift, type: TideEventType): number => {
  const { scale, offset } = getHeightMap(shift, type);

  return offset + scale * height;
};

/**
 * The base-port height where a high and a low water height map meet.
 * Undefined for parallel maps, a single map included, which never meet.
 */
export const getMapCrossing = (
  high: { scale: number; offset: number },
  low: { scale: number; offset: number },
): number | undefined => {
  const slopeGap = high.scale - low.scale;
  if (slopeGap === 0) {
    return undefined;
  }

  return (low.offset - high.offset) / slopeGap;
};

/**
 * A base-port curve height as the secondary port sees it. Above where the high and low water maps
 * cross it takes the high water one and below it the low water one, so the curve stays continuous.
 */
export function shiftHeight(height: number, shift: Shift): number {
  const high = shiftEventHeight(height, shift, 'high');
  const low = shiftEventHeight(height, shift, 'low');
  const slopeGap = getHeightMap(shift, 'high').scale - getHeightMap(shift, 'low').scale;
  const isHighSide = (high - low) * slopeGap >= 0;

  return isHighSide ? high : low;
}

const HOUR_MS = 3600_000;
const PARTITION_H = 240.0;

interface Prepared {
  constituent: Constituent;
  H: number;
  phaseRad: number;
  speed: number; // rad/hour, at t0
  V0: number; // rad, at t0
}

/** A prepared constituent with its node factors u (rad) and f at one instant. */
interface Term extends Prepared {
  u: number;
  f: number;
}

function hoursBetween(t0: Date, t: Date): number {
  return (t.getTime() - t0.getTime()) / HOUR_MS;
}

/**
 * Build Slope Scan: a function giving the curve's slope one step further on from startH each call.
 * It turns every wave by a fixed angle, which is much cheaper than a sine per wave per step.
 */
const buildSlopeScan = (terms: readonly Term[], startH: number, stepH: number): (() => number) => {
  const waves = terms.map(({ H, f, speed, V0, u, phaseRad }) => {
    const size = -speed * H * f;
    const angle = speed * startH + (V0 + u) - phaseRad;
    return {
      sin: size * Math.sin(angle),
      cos: size * Math.cos(angle),
      stepSin: Math.sin(speed * stepH),
      stepCos: Math.cos(speed * stepH),
    };
  });

  return () => {
    let slope = 0;
    for (const wave of waves) {
      const { sin, cos, stepSin, stepCos } = wave;
      wave.sin = sin * stepCos + cos * stepSin;
      wave.cos = cos * stepCos - sin * stepSin;
      slope += wave.sin;
    }
    return slope;
  };
};

export class Tide {
  private model: ConstituentJSON[];

  constructor(data: StationData) {
    // Normalise: amplitudes positive, phase in [0, 360).
    this.model = data.constituents.map(({ name, amplitude, phase }) => {
      let amp = amplitude;
      let ph = phase;
      if (amp < 0) {
        amp = -amp;
        ph = ph + 180.0;
      }
      return { name, amplitude: amp, phase: mod360(ph) };
    });
  }

  /** Per-constituent speed and equilibrium argument at t0 (radians). */
  private prepare(t0: Date): Prepared[] {
    const a0 = astro(t0);
    return this.model.map(({ name, amplitude, phase }) => {
      const c = NAME2CONST.get(name);
      if (!c) {
        throw new Error(`Unknown constituent: ${name}`);
      }
      return {
        constituent: c,
        H: amplitude,
        phaseRad: d2r * phase,
        speed: d2r * c.speed(a0),
        V0: d2r * c.V(a0),
      };
    });
  }

  /** Each constituent with its node factors at a given instant. */
  private buildTerms(prep: readonly Prepared[], t: Date): Term[] {
    const a = astro(t);
    return prep.map(prepared => ({
      ...prepared,
      u: d2r * mod360(prepared.constituent.u(a)),
      f: prepared.constituent.f(a),
    }));
  }

  /**
   * Modelled height at each instant. Mirrors pytides `at()`: speed and V0 are
   * evaluated once at t0 = times[0]; node factors are held constant across each
   * 240-hour partition, evaluated at the partition midpoint.
   */
  heightsAt(times: Date[]): number[] {
    const [t0] = times;
    if (!t0) {
      return [];
    }

    const prep = this.prepare(t0);

    // Group samples by 240h partition from t0.
    const blocks = new Map<number, { hour: number; position: number }[]>();
    times.forEach((time, position) => {
      const hour = hoursBetween(t0, time);
      const block = Math.floor(hour / PARTITION_H);
      const samples = blocks.get(block);
      if (samples) {
        samples.push({ hour, position });
      } else {
        blocks.set(block, [{ hour, position }]);
      }
    });

    const out = new Array<number>(times.length).fill(0);
    for (const [block, samples] of blocks) {
      const midpoint = new Date(t0.getTime() + (block + 0.5) * PARTITION_H * HOUR_MS);
      const terms = this.buildTerms(prep, midpoint);
      for (const { hour, position } of samples) {
        let sum = 0;
        for (const { H, f, speed, V0, u, phaseRad } of terms) {
          sum += H * f * Math.cos(speed * hour + (V0 + u) - phaseRad);
        }
        out[position] = sum;
      }
    }
    return out;
  }

  /** Convenience: height at a single instant. */
  heightAt(t: Date): number {
    return getAt(this.heightsAt([t]), 0);
  }

  /**
   * High and low waters in [t0, t1]. Found as roots of the analytic derivative
   * of the height curve (node factors held at the window midpoint). Each event
   * height is taken from `heightsAt` so it matches the height curve exactly.
   */
  extrema(t0: Date, t1: Date, padHours = 2): TideEvent[] {
    const midpoint = new Date((t0.getTime() + t1.getTime()) / 2);
    const terms = this.buildTerms(this.prepare(t0), midpoint);

    // Derivative of height wrt hours-from-t0 (per hour).
    const slope = (h: number): number => {
      let s = 0;
      for (const { H, f, speed, V0, u, phaseRad } of terms) {
        s += -speed * H * f * Math.sin(speed * h + (V0 + u) - phaseRad);
      }
      return s;
    };

    const startH = -padHours;
    const endH = hoursBetween(t0, t1) + padHours;
    const stepH = 1 / 6; // 10-minute scan for sign changes
    const events: TideEvent[] = [];

    const nextSlope = buildSlopeScan(terms, startH, stepH);
    let prevH = startH;
    let prevS = slope(prevH);
    for (let h = startH + stepH; h <= endH; h += stepH) {
      const s = nextSlope();
      if (prevS === 0) {
        prevS = s === 0 ? 1e-12 : s;
      }
      if (prevS * s < 0) {
        // Bisect for the zero of slope.
        let lo = prevH;
        let hi = h;
        let sLo = prevS;
        for (let i = 0; i < 60; i++) {
          const mid = (lo + hi) / 2;
          const sMid = slope(mid);
          if (sMid === 0) {
            lo = hi = mid;
            break;
          }
          if (sLo * sMid < 0) {
            hi = mid;
          } else {
            lo = mid;
            sLo = sMid;
          }
          if (hi - lo < 1e-7) {
            break;
          }
        }
        const root = (lo + hi) / 2;
        const time = new Date(t0.getTime() + root * HOUR_MS);
        // High when slope passes + -> - ; low when - -> + .
        const type: TideEventType = prevS > 0 ? 'high' : 'low';
        if (time >= t0 && time <= t1) {
          events.push({ time, height: this.heightAt(time), type });
        }
      }
      prevH = h;
      prevS = s;
    }
    return events;
  }
}

/** Apply a secondary-port shift (time offset + height scale) to each event. */
export function applyShift(events: TideEvent[], shift: Shift): TideEvent[] {
  return events.map(e => {
    const dtMin = e.type === 'high' ? shift.hw_time_min : shift.lw_time_min;
    return {
      time: new Date(e.time.getTime() + dtMin * 60_000),
      height: shiftEventHeight(e.height, shift, e.type),
      type: e.type,
    };
  });
}
