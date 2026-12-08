import { test, expect } from 'vitest';
import { sum } from '../src/sum';

test('sums', () => {
  expect(sum([1, 2])).toBe(3);
});
