import { describe, expect, it } from 'vitest';
import { fmtMs } from './errors';

describe('fmtMs', () => {
  it('rounds to whole milliseconds', () => {
    expect(fmtMs(539.6)).toBe('540 ms');
    expect(fmtMs(0)).toBe('0 ms');
  });
  it('shows a dash, never "0 ms", when nothing was measured', () => {
    expect(fmtMs(null)).toBe('-');
    expect(fmtMs(undefined)).toBe('-');
  });
});
