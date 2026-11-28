import { describe, expect, it } from 'vitest';
import { heatmapSrc, isGradcamOff, nextTab, planGradcam } from './gradcam';

const withoutCam = { gradcam_png_base64: null };

describe('planGradcam for a fresh analysis', () => {
  const source = { kind: 'analysis', analysisId: 'a1' } as const;

  it('fetches once when nothing is known yet', () => {
    expect(planGradcam(source, withoutCam, {}, {})).toEqual({ action: 'fetch', analysisId: 'a1' });
  });

  it('uses the heatmap that came with the classification, without a request', () => {
    expect(planGradcam(source, { gradcam_png_base64: 'AAA' }, {}, {})).toEqual({ action: 'show', heatmap: 'AAA' });
  });

  it('reuses a heatmap that was already fetched', () => {
    expect(planGradcam(source, withoutCam, { a1: 'BBB' }, {})).toEqual({ action: 'show', heatmap: 'BBB' });
  });

  it('never asks again after a failure: the tab is blocked for that id', () => {
    const plan = planGradcam(source, withoutCam, {}, { a1: true });
    expect(plan).toEqual({ action: 'blocked', reason: 'failed' });
    expect(isGradcamOff(plan)).toBe(true);
  });

  it('a failure for one analysis does not block another', () => {
    expect(planGradcam({ kind: 'analysis', analysisId: 'a2' }, withoutCam, {}, { a1: true })).toEqual({ action: 'fetch', analysisId: 'a2' });
  });

  it('has nothing to explain without a classification', () => {
    expect(isGradcamOff(planGradcam(source, null, {}, {}))).toBe(true);
  });
});

describe('planGradcam for a saved scan (history)', () => {
  it('shows the stored heatmap, and never plans a fetch', () => {
    expect(planGradcam({ kind: 'saved', url: 'https://x.test/g.png' }, withoutCam, {}, {})).toEqual({ action: 'show', heatmap: 'https://x.test/g.png' });
  });

  it.each([null, undefined, ''])('turns the tab off when gradcam_url is %p, without any request', (url) => {
    const plan = planGradcam({ kind: 'saved', url }, withoutCam, {}, {});
    expect(plan).toEqual({ action: 'blocked', reason: 'not-saved' });
    expect(isGradcamOff(plan)).toBe(true);
  });
});

describe('heatmapSrc', () => {
  it('wraps bare base64 as a PNG data URL', () => {
    expect(heatmapSrc('iVBOR')).toBe('data:image/png;base64,iVBOR');
  });
  it('passes URLs and data URLs through', () => {
    expect(heatmapSrc('https://x.test/g.png')).toBe('https://x.test/g.png');
    expect(heatmapSrc('/files/g.png')).toBe('/files/g.png');
    expect(heatmapSrc('data:image/png;base64,AA')).toBe('data:image/png;base64,AA');
  });
});

describe('nextTab', () => {
  const tabs = ['original', 'boxes', 'gradcam'] as const;
  const gradcamOff = (t: string) => t === 'gradcam';

  it('moves and wraps in both directions', () => {
    expect(nextTab(tabs, 'original', 1, () => false)).toBe('boxes');
    expect(nextTab(tabs, 'gradcam', 1, () => false)).toBe('original');
    expect(nextTab(tabs, 'original', -1, () => false)).toBe('gradcam');
  });

  it('skips a tab that is off', () => {
    expect(nextTab(tabs, 'boxes', 1, gradcamOff)).toBe('original');
    expect(nextTab(tabs, 'original', -1, gradcamOff)).toBe('boxes');
  });

  it('can leave a tab that has just turned off', () => {
    expect(nextTab(tabs, 'gradcam', -1, gradcamOff)).toBe('boxes');
  });

  it('returns null when nothing else can be selected', () => {
    expect(nextTab(['only'] as const, 'only', 1, () => false)).toBeNull();
  });
});
