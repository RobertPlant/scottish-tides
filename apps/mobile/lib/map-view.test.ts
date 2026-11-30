import assert from 'node:assert/strict';
import { test } from 'node:test';

import { clampMapView, findNearestMarker, zoomMapView } from './map-view';

const SIZE = { w: 300, h: 500 };

test('clampMapView keeps zoom within 1-8x and the content covering the frame', () => {
  assert.deepEqual(clampMapView({ k: 0.5, x: 10, y: 10 }, SIZE), { k: 1, x: 0, y: 0 });
  assert.deepEqual(clampMapView({ k: 20, x: -5000, y: 0 }, SIZE), { k: 8, x: -2100, y: 0 });
  assert.deepEqual(clampMapView({ k: 2, x: -100, y: -200 }, SIZE), { k: 2, x: -100, y: -200 });
});

test('zoomMapView keeps the focal point where it was on screen', () => {
  const start = { k: 2, x: -100, y: -50 };
  const focal = { x: 120, y: 80 };
  const zoomed = zoomMapView(start, 1.5, focal);
  const baseX = (focal.x - start.x) / start.k;
  const baseY = (focal.y - start.y) / start.k;

  assert.equal(zoomed.k, 3);
  assert.ok(Math.abs(baseX * zoomed.k + zoomed.x - focal.x) < 1e-9);
  assert.ok(Math.abs(baseY * zoomed.k + zoomed.y - focal.y) < 1e-9);
  assert.equal(zoomMapView(start, 100, focal).k, 8);
});

test('findNearestMarker picks the closest in reach, the first of equals, and null out of reach', () => {
  const markers = [
    { id: 'far', x: 50, y: 0 },
    { id: 'tie-first', x: 10, y: 0 },
    { id: 'near', x: 0, y: 6 },
    { id: 'tie-second', x: -10, y: 0 },
  ];
  const getPosition = (marker: (typeof markers)[number]) => marker;

  assert.equal(findNearestMarker(markers, getPosition, { x: 0, y: 0 }, 18)?.id, 'near');
  const ties = markers.filter(marker => marker.id !== 'near');
  assert.equal(findNearestMarker(ties, getPosition, { x: 0, y: 0 }, 18)?.id, 'tie-first');
  assert.equal(findNearestMarker(markers, getPosition, { x: 200, y: 200 }, 18), null);
  assert.equal(findNearestMarker(markers, getPosition, { x: 0, y: 24 }, 18)?.id, 'near', 'the radius is inclusive');
});
