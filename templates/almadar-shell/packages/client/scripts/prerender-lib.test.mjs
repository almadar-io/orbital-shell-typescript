import { describe, it, expect } from 'vitest';
import { routeFile, sitemap, robots, scenesReady, startFailures, leaksLocalOrigin, shellFile } from './prerender-lib.mjs';

const manifest = {
  site: { origin: 'https://orb.almadar.io/' },
  routes: [
    { path: '/', access: 'public', indexing: 'index' },
    { path: '/ar', access: 'public', indexing: 'index' },
    { path: '/posts/:id', access: 'public', indexing: 'index' },
  ],
};

describe('prerender helpers', () => {
  it('maps routes to their index.html', () => {
    expect(routeFile('/')).toBe('index.html');
    expect(routeFile('/ar')).toBe('ar/index.html');
    expect(routeFile('/ar/blog/why')).toBe('ar/blog/why/index.html');
  });

  it('control: a route with params is not static', () => {
    expect(routeFile('/posts/:id')).toBeNull();
  });

  it('lists every concrete indexed public route in the sitemap', () => {
    const xml = sitemap(manifest);
    expect(xml).toContain('<loc>https://orb.almadar.io/</loc>');
    expect(xml).toContain('<loc>https://orb.almadar.io/ar</loc>');
    expect(xml).not.toContain(':id');
  });

  it('points robots at the sitemap', () => {
    expect(robots({ site: { origin: 'https://almadar.io' }, routes: [] })).toContain('Sitemap: https://almadar.io/sitemap.xml');
  });
});

describe('a page is captured once its scene canvases say they are laid out', () => {
  const page = (marks, mounted = true) => {
    globalThis.document = {
      querySelector: (selector) => (selector === '[data-orb-mounted]' && mounted ? {} : null),
      querySelectorAll: () => marks.map((m) => ({ getAttribute: (name) => (name === 'data-orb-ready' ? m : null) })),
    };
  };

  it('a page with no scene canvas is ready as it is', () => {
    page([]);
    expect(scenesReady()).toBe(true);
  });

  it('a page whose every scene canvas is marked ready is ready', () => {
    page(['true', 'true']);
    expect(scenesReady()).toBe(true);
  });

  it('a page whose traits have not mounted yet is not ready, even with no canvas on it', () => {
    page([], false);
    expect(scenesReady()).toBe(false);
  });

  it('control: one scene canvas not yet marked keeps the page waiting', () => {
    page(['true', null]);
    expect(scenesReady()).toBe(false);
  });
});

describe('leaksLocalOrigin', () => {
  const local = 'http://127.0.0.1:63516';
  it('finds the prerender server in a written page', () => {
    expect(leaksLocalOrigin('<link rel="stylesheet" href="http://127.0.0.1:63516/themes.css">', local)).toBe(true);
  });
  it('control: a root-relative link and another local port are not the server', () => {
    expect(leaksLocalOrigin('<link rel="stylesheet" href="/themes.css"><p>http://127.0.0.1:8181</p>', local)).toBe(false);
  });
});

describe('shellFile', () => {
  it('maps a shell build URL to its file in the local shell folder', () => {
    expect(shellFile('https://shell.almadar.io/c748b3ec17530d7f/assets/main.js', 'https://shell.almadar.io', '/w/web-shell')).toBe('/w/web-shell/c748b3ec17530d7f/assets/main.js');
  });

  it('control: a trailing slash on the shell origin maps the same', () => {
    expect(shellFile('https://shell.almadar.io/b/assets/x.wasm', 'https://shell.almadar.io/', '/w/web-shell')).toBe('/w/web-shell/b/assets/x.wasm');
  });

  it('control: a URL on another origin is not a shell file', () => {
    expect(shellFile('https://orb.almadar.io/b/assets/main.js', 'https://shell.almadar.io', '/w/web-shell')).toBeNull();
  });

  it('control: a path that climbs out of the shell folder is refused', () => {
    expect(shellFile('https://shell.almadar.io/%2e%2e/secret', 'https://shell.almadar.io', '/w/web-shell')).toBeNull();
  });
});

describe('a page that painted a start failure is refused', () => {
  const page = (cards) => {
    globalThis.document = {
      querySelectorAll: (selector) => (selector === '[data-testid="start-failure"]' ? cards.map((textContent) => ({ textContent })) : []),
    };
  };

  it('says what each failed trait painted', () => {
    page(['VideoPage failed to start Server error: unknown trait: TasksLayout', 'Footer failed to start']);
    expect(startFailures('start-failure')).toEqual(['VideoPage failed to start Server error: unknown trait: TasksLayout', 'Footer failed to start']);
    delete globalThis.document;
  });

  it('control: a page whose traits all started has none', () => {
    page([]);
    expect(startFailures('start-failure')).toEqual([]);
    delete globalThis.document;
  });
});
