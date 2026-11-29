import { describe, expect, it } from 'vitest';
import { HERO_SIZES, heroPreloadScript, imageLoading } from './heroImage';

const files = [
  'assets/index-ORCrU-xN.js', 'assets/index-CGU3cuvJ.css', 'assets/logo-96-DiZQya_p.png',
  'assets/heroine-960-CD5tUGHj.webp', 'assets/heroine-640-C3YLB-DV.webp',
];

describe('heroPreloadScript', () => {
  it('preloads both hero widths as one srcset (smallest as the fallback href), with the same sizes the <img> uses', () => {
    const s = heroPreloadScript(files)!;
    expect(s).toContain(`'imagesrcset',"/assets/heroine-640-C3YLB-DV.webp 640w, /assets/heroine-960-CD5tUGHj.webp 960w"`);
    expect(s).toContain(JSON.stringify(HERO_SIZES));
    expect(s).toContain(`l.href="/assets/heroine-640-C3YLB-DV.webp"`);
    expect(s).toContain(`l.as='image'`);
    expect(s).toContain(`'fetchpriority','high'`);
  });

  it('runs only on the landing page, so no other page pays for the photo', () => {
    const s = heroPreloadScript(files)!;
    expect(s.startsWith(`if(location.pathname==='/'){`)).toBe(true);
    expect(s.endsWith('}')).toBe(true);
  });

  it('honors a base path', () => {
    expect(heroPreloadScript(files, '/app/')).toContain(`l.href="/app/assets/heroine-640-C3YLB-DV.webp"`);
  });

  it('injects nothing when the hero files are not in the build, and ignores look-alike files', () => {
    expect(heroPreloadScript(['assets/index-a.js'])).toBeNull();
    expect(heroPreloadScript(['assets/heroine1-640-x.png', 'assets/heroine-640-x.png', 'assets/not-heroine-640-x.webp'])).toBeNull();
  });
});

describe('imageLoading', () => {
  it('never lazy-loads the LCP photo and asks for high priority', () => {
    expect(imageLoading(true)).toEqual({ loading: 'eager', fetchpriority: 'high' });
  });
  it('lazy-loads every other photo, with no priority', () => {
    expect(imageLoading(false)).toEqual({ loading: 'lazy' });
  });
});
