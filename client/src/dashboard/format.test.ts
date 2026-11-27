import { expect, test } from 'vitest';
import { delta, formatPeriod, formatValue, niceMax } from './format';

const nb = (s: string) => s.replace(/\s/g, ' ');
test('values', () => {
  expect(nb(formatValue('money', '38774.67'))).toBe('38 774,67');
  expect(nb(formatValue('count', 2668))).toBe('2 668');
  expect(formatValue('ratio', 0.538011)).toMatch(/^53,8\s%$/);
  expect(formatValue('money', null)).toBe('н/д');
});
test('deltas', () => {
  expect(delta('count', 508, 461)).toEqual({ text: '+10,2 %', direction: 'up' });
  expect(delta('ratio', 0.5, 0.52)).toEqual({ text: '-2,0 п.п.', direction: 'down' });
  expect(delta('money', '10', '0')).toBeNull();
  expect(delta('money', '-10', '-20')?.direction).toBe('up');
});
test('periods and axis', () => {
  expect(formatPeriod({ from: '2026-11-01', to: '2026-11-10' })).toMatch(/^1 нояб\.? – 10 нояб\.? 2026$/);
  expect(formatPeriod({ from: '2025-12-30', to: '2026-01-02' })).toMatch(/2025 – 2 янв/);
  expect(niceMax(87)).toBe(100);
  expect(niceMax(2291)).toBe(2500);
  expect(niceMax(0)).toBe(1);
});
