import { describe, expect, it } from 'vitest';
import appSource from '../App.tsx?raw';
import exportSource from './export.ts?raw';
import indexHtml from '../../index.html?raw';

// Guards for first-load weight: what the landing page needs stays in the entry chunk, everything else is loaded when asked for.
describe('code splitting', () => {
  it('loads jsPDF only when a PDF is made (a type-only import at the top, a dynamic import where the PDF is built)', () => {
    expect(exportSource).toMatch(/^import type \{ jsPDF \} from 'jspdf';/m);
    expect(exportSource).not.toMatch(/^import \{[^}]*\} from 'jspdf'/m);
    expect(exportSource).toMatch(/await import\('jspdf'\)/);
  });

  it('keeps only Home and the layout in the entry chunk: every other page is a lazy route', () => {
    for (const page of ['HowItWorks', 'Scan', 'Result', 'DetectResult', 'About', 'Auth', 'Analyze', 'Chat', 'Dashboard']) {
      expect(appSource).not.toMatch(new RegExp(`^import .* from './pages/${page}'`, 'm'));
      expect(appSource).toContain(`import('./pages/${page}')`);
    }
    expect(appSource).toMatch(/^import Home from '.\/pages\/Home';/m);
  });
});

describe('fonts and first paint', () => {
  it('serves its fonts itself: no request to Google Fonts, and the one font every page uses is preloaded', () => {
    expect(indexHtml).not.toMatch(/fonts\.(googleapis|gstatic)\.com/);
    expect(indexHtml).toMatch(/rel="preload" as="font" type="font\/woff2" href="\/fonts\/inter-latin\.woff2" crossorigin/);
  });
});
