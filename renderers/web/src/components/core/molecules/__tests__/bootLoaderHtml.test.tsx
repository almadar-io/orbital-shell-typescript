import { describe, it, expect } from 'vitest';
import { BOOT_STATIC_ATTRIBUTE, renderBootLoaderHtml } from '../bootLoaderHtml';

describe('renderBootLoaderHtml', () => {
  it('draws the declared loader with the shell LoadingState, its lines and its own CSS, under the static marker', () => {
    const html = renderBootLoaderHtml({ messages: ['one', 'two'], message: 'Loading', background: '#111111', foreground: '#eeeeee' });
    expect(html.startsWith(`<div ${BOOT_STATIC_ATTRIBUTE}="">`)).toBe(true);
    expect(html).toContain('data-orb-loader=""');
    expect(html).toContain('data-orb-loader-line="0"');
    expect(html).toContain('data-orb-loader-line="1"');
    expect(html).toContain('@keyframes orbLoaderLine');
    expect(html).toContain('Loading');
  });

  it('control: it carries no loading-state marker, so nothing else treats it as a spinner', () => {
    expect(renderBootLoaderHtml({ messages: ['x'] })).not.toContain('data-loading-state');
  });
});
