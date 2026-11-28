import type { Classification } from '@acnevision/shared';

/**
 * Where the Grad-CAM heatmap comes from.
 * - `analysis`: a fresh result. It may ride along with the classification, or be fetched once by analysis id.
 * - `saved`: a scan from the history. Only the stored `gradcam_url` counts; nothing is ever requested for it.
 */
export type GradcamSource =
  | { kind: 'analysis'; analysisId: string }
  | { kind: 'saved'; url: string | null | undefined };

export type GradcamPlan =
  | { action: 'show'; heatmap: string }
  | { action: 'fetch'; analysisId: string }
  /** The tab stays off; `reason` picks the one inline message. */
  | { action: 'blocked'; reason: 'not-saved' | 'failed' }
  /** No classification, so there is nothing to explain. */
  | { action: 'none' };

/** What to do when the Grad-CAM tab is opened. `loaded` and `failed` are keyed by analysis id. */
export function planGradcam(
  source: GradcamSource,
  classification: Pick<Classification, 'gradcam_png_base64'> | null,
  loaded: Readonly<Record<string, string>>,
  failed: Readonly<Record<string, true>>,
): GradcamPlan {
  if (source.kind === 'saved') {
    return source.url ? { action: 'show', heatmap: source.url } : { action: 'blocked', reason: 'not-saved' };
  }
  if (!classification) return { action: 'none' };
  const id = source.analysisId;
  if (failed[id]) return { action: 'blocked', reason: 'failed' }; // one failure is final: no request on every click
  const ready = loaded[id] || classification.gradcam_png_base64;
  return ready ? { action: 'show', heatmap: ready } : { action: 'fetch', analysisId: id };
}

export const isGradcamOff = (plan: GradcamPlan) => plan.action === 'blocked' || plan.action === 'none';

/** The API sends bare base64; a saved scan sends a (signed) URL. Both end up as an <img> src. */
export function heatmapSrc(heatmap: string): string {
  return /^(https?:|data:|blob:|\/)/i.test(heatmap) ? heatmap : `data:image/png;base64,${heatmap}`;
}

/** Next tab for an arrow key, skipping tabs that are off. Returns null when nothing else can be selected. */
export function nextTab<T extends string>(
  tabs: readonly T[], current: T, direction: 1 | -1, isOff: (tab: T) => boolean,
): T | null {
  let i = tabs.indexOf(current);
  for (let n = 0; n < tabs.length; n++) {
    i = (i + direction + tabs.length) % tabs.length;
    if (tabs[i] !== current && !isOff(tabs[i])) return tabs[i];
  }
  return null;
}
