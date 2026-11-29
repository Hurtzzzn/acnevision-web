import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { HeroVisual } from './HeroVisual';
import { ZoomPhoto } from './SamplePhoto';

const imgs = (html: string) => html.match(/<img[^>]*>/g) ?? [];

describe('home images and layout shift', () => {
  it('the hero photo is the one image loaded eagerly at high priority, with its size reserved and a srcset', () => {
    const [hero] = imgs(renderToStaticMarkup(<HeroVisual />));
    expect(hero).toContain('loading="eager"');
    expect(hero).toContain('fetchpriority="high"');
    expect(hero).not.toContain('loading="lazy"');
    expect(hero).toMatch(/width="\d+"/);
    expect(hero).toMatch(/height="\d+"/);
    expect(hero).toMatch(/srcSet="[^"]*640w[^"]*960w"/i);
  });

  it('a photo further down is lazy, not high priority, and also keeps its size', () => {
    const [img] = imgs(renderToStaticMarkup(<ZoomPhoto zoom={{ scale: 2, cx: 0.5, cy: 0.5, aspect: 1.6 }} />));
    expect(img).toContain('loading="lazy"');
    expect(img).not.toContain('fetchpriority');
    expect(img).toMatch(/width="\d+"/);
    expect(img).toMatch(/height="\d+"/);
  });
});
