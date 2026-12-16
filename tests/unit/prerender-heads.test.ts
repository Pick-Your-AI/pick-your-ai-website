import { describe, expect, it } from 'vitest';
import { renderHead } from '../../scripts/prerender-heads';
import { resolveRouteMeta } from '../../src/app/route-meta';

const INDEX = `<html><head>
    <title>Pick Your AI</title>
    <meta name="description" content="x" />
    <meta property="og:title" content="x" />
    <meta property="og:description" content="x" />
    <meta property="og:url" content="x" />
    <meta name="twitter:title" content="x" />
    <meta name="twitter:description" content="x" />
  </head><body></body></html>`;

describe('renderHead', () => {
  it('does not expand $ replacement patterns in manifest text', () => {
    const meta = { ...resolveRouteMeta('/about'), title: 'A $& B $` C', description: "D $' E" };
    const html = renderHead(INDEX, meta);
    expect(html).toContain('<title>A $&amp; B $` C</title>');
    expect(html).toContain(`<meta name="description" content="D $' E" />`);
  });
});
