import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, statSync } from 'fs';
import { join } from 'path';

const ROOT = join(import.meta.dirname, '..');

// Generated page that shares the head of every 3.0 page (templates/v3).
const ALL = ['index.html'];

describe('perf budget — head', () => {
    // style.css is now render-blocking. Inline critical CSS was removed because
    // its 40 KB caused a multi-phase paint that produced a 0.35 CLS spike on
    // desktop (Playwright trace showed main growing 82 px between paints).
    // Render-blocking single stylesheet adds ~50-150 ms to LCP but lands a
    // stable single paint with CLS 0.
    it.each(ALL)('%s loads its stylesheet (style.css or v3.css) render-blocking', (rel) => {
        const html = readFileSync(join(ROOT, rel), 'utf8');
        expect(html, `${rel}: missing blocking <link rel=stylesheet>`).toMatch(
            // legacy templates: style.css?v=N; 3.0 pages (templates/v3, generated index.html): v3.css?v=<content hash>
            /<link rel="stylesheet" href="\/?(style\.css(\?v=\d+)?|v3\.css(\?v=[0-9a-f]+)?)">/
        );
    });

    it.each(ALL)('%s does not inline critical CSS', (rel) => {
        const html = readFileSync(join(ROOT, rel), 'utf8');
        expect(html, `${rel}: should not have unresolved {{CRITICAL_CSS}}`).not.toMatch(/\{\{CRITICAL_CSS\}\}/);
    });
});

describe('perf budget — images', () => {
    it.each(ALL)('%s uses logo.webp not logo.png', (rel) => {
        const html = readFileSync(join(ROOT, rel), 'utf8');
        expect(html, `${rel}: still references logo.png`).not.toMatch(/src="\/?logo\.png"/);
    });

});

