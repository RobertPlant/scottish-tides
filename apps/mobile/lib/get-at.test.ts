import assert from 'node:assert/strict';
import { test } from 'node:test';

import { getAt } from './get-at';

test('getAt reads from either end, falsy items included', () => {
  assert.equal(getAt([0, 1, 2], 0), 0);
  assert.equal(getAt([0, 1, 2], -1), 2);
});

test('getAt throws past the end rather than handing back undefined', () => {
  assert.throws(() => getAt([0, 1, 2], 3), /No item at 3 in a list of 3/);
  assert.throws(() => getAt([], -1), RangeError);
});
