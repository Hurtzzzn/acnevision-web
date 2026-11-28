import { describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom/server';
import { COPY, type ResultData } from '@acnevision/shared';

const h = vi.hoisted(() => ({ getGradcam: vi.fn() }));
vi.mock('../lib/runtime', () => ({ api: { getGradcam: h.getGradcam }, mock: null, supabase: null }));

import { ResultView } from './ResultView';

const data: ResultData = {
  image: { width: 300, height: 400 },
  lesions: [{ idx: 0, bbox: { x1: 0.4, y1: 0.4, x2: 0.45, y2: 0.45 }, det_confidence: 0.9, label: 'Jerawat' }],
  summary: { total_lesions: 1 },
  classification: {
    severity: 'mild', confidence: 0.8, is_low_confidence: false,
    probabilities: { mild: 0.8, moderate: 0.1, severe: 0.05, very_severe: 0.05 },
  },
};

const render = (gradcam: Parameters<typeof ResultView>[0]['gradcam']) =>
  renderToStaticMarkup(
    <StaticRouter location="/">
      <ResultView analysis={data} imageUrl="/p.jpg" gradcam={gradcam} />
    </StaticRouter>,
  );

/** The opening tag of the Grad-CAM tab button. */
const gradcamTab = (html: string) => html.match(/<button[^>]*role="tab"[^>]*>Grad-CAM<\/button>/)?.[0] ?? '';

describe('ResultView in history mode (saved scan)', () => {
  it('turns the Grad-CAM tab off and says why, when no heatmap was stored', () => {
    const html = render({ kind: 'saved', url: null });
    expect(gradcamTab(html)).toContain('aria-disabled="true"');
    expect(html).toContain(COPY.result.gradcamNotSaved);
    expect(html).toContain('Grad-CAM tidak tersimpan untuk analisis ini');
    expect(h.getGradcam).not.toHaveBeenCalled(); // history never asks the API for a heatmap
  });

  it('keeps the tab usable when a heatmap was stored', () => {
    const html = render({ kind: 'saved', url: 'https://x.test/g.png' });
    expect(gradcamTab(html)).not.toContain('aria-disabled');
    expect(html).not.toContain(COPY.result.gradcamNotSaved);
  });

  it('shows the note once, and the other tabs stay normal', () => {
    const html = render({ kind: 'saved', url: undefined });
    expect(html.split(COPY.result.gradcamNotSaved)).toHaveLength(2);
    expect(html.match(/aria-disabled="true"/g)).toHaveLength(1);
  });
});

describe('ResultView for a fresh analysis', () => {
  it('starts with the Grad-CAM tab on and no request made', () => {
    const html = render({ kind: 'analysis', analysisId: 'a1' });
    expect(gradcamTab(html)).not.toContain('aria-disabled');
    expect(html).not.toContain(COPY.result.gradcamFailed);
    expect(h.getGradcam).not.toHaveBeenCalled();
  });
});
