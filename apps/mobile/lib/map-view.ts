export type MapView = {
  k: number; // zoom factor
  x: number; // screen-space translation applied after scaling
  y: number;
};

export type MapSize = { w: number; h: number };

export type Point = { x: number; y: number };

export const MAX_ZOOM = 8;

export const clamp = (value: number, lo: number, hi: number) => Math.min(Math.max(value, lo), hi);

/** Clamp Map View: zoom kept to 1-8x, and the scaled content kept covering the frame (no empty gutters). */
export const clampMapView = (view: MapView, size: MapSize): MapView => {
  const k = clamp(view.k, 1, MAX_ZOOM);

  return { k, x: clamp(view.x, size.w * (1 - k), 0), y: clamp(view.y, size.h * (1 - k), 0) };
};

/** Zoom Map View: scale from `start` by `factor` around a focal point (screen px), keeping that point still. */
export const zoomMapView = (start: MapView, factor: number, focal: Point): MapView => {
  const k = clamp(start.k * factor, 1, MAX_ZOOM);
  const ratio = k / start.k;

  return { k, x: focal.x - (focal.x - start.x) * ratio, y: focal.y - (focal.y - start.y) * ratio };
};

const getDistance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Find Nearest Marker: the item closest to `point` within `radius`, or null when none is that close. */
export const findNearestMarker = <T>(
  items: readonly T[],
  getPosition: (item: T) => Point,
  point: Point,
  radius: number,
): T | null => {
  const inReach = items
    .map(item => ({ item, distance: getDistance(getPosition(item), point) }))
    .filter(candidate => candidate.distance <= radius);
  // first of equals wins, as a strict < scan would
  const nearest = inReach.reduce<(typeof inReach)[number] | null>(
    (best, candidate) => (best && best.distance <= candidate.distance ? best : candidate),
    null,
  );

  return nearest?.item ?? null;
};
