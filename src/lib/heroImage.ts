/**
 * The home hero photo is the largest thing above the fold (LCP). The page is a single-page app, so the <img> only exists after the
 * script has run; a preload added from the HTML lets the browser start fetching the photo while the script is still downloading.
 * The build injects it (see vite.config.ts) and `HERO_SIZES` is shared with the <img>, so both pick the same file from the srcset.
 */
/**
 * Width the hero photo is shown at, so the browser picks the smallest file that is sharp enough: up to 22rem (and the width
 * between the page margins) on a phone, 26rem from sm, 28rem from md. The old "90vw" overstated it and made phones fetch the
 * 960w file (about twice the bytes) for a photo drawn about 340px wide.
 */
export const HERO_SIZES = '(min-width: 768px) 28rem, (min-width: 640px) 26rem, min(22rem, calc(100vw - 4.5rem))';

/** Matches the hashed names Vite gives the two hero files, for example `assets/heroine-640-C3YLB-DV.webp`. */
const HERO_FILE = /(?:^|\/)heroine-(\d+)-[\w-]+\.webp$/;

/**
 * Inline script for index.html that preloads the hero photo, only on the landing page (`/`), so no other page pays for it.
 * `bundleFiles` are the emitted file names. Returns null when the hero files are not in the build (then nothing is injected).
 */
export function heroPreloadScript(bundleFiles: readonly string[], base = '/'): string | null {
  const widths = bundleFiles
    .map((f) => ({ file: f, w: Number(HERO_FILE.exec(f)?.[1]) }))
    .filter((x) => Number.isFinite(x.w) && x.w > 0)
    .sort((a, b) => a.w - b.w);
  if (widths.length === 0) return null;
  const url = (f: string) => `${base}${f.replace(/^\//, '')}`;
  const srcset = widths.map((x) => `${url(x.file)} ${x.w}w`).join(', ');
  const body = [
    `var l=document.createElement('link');`,
    `l.rel='preload';l.as='image';`,
    `l.setAttribute('fetchpriority','high');`,
    `l.setAttribute('imagesrcset',${JSON.stringify(srcset)});`,
    `l.setAttribute('imagesizes',${JSON.stringify(HERO_SIZES)});`,
    `l.href=${JSON.stringify(url(widths[0].file))};`,
    `document.head.appendChild(l);`,
  ].join('');
  return `if(location.pathname==='/'){${body}}`;
}

/**
 * Loading hints for an image. The LCP photo is never lazy and is fetched at high priority; React 18 does not know `fetchPriority`,
 * so the lowercase attribute is set (a plain HTML attribute, no warning). Everything else loads lazily; each caller gives width and
 * height, so no photo moves the page when it arrives.
 */
export function imageLoading(priority: boolean): Record<string, string> {
  return priority ? { loading: 'eager', fetchpriority: 'high' } : { loading: 'lazy' };
}
