import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loaderProps, writeBootLoader } from './boot-loader-lib.mjs';

const slot = { type: 'loading-state', untilReady: true, messages: ['Pozdravljeni', 'Hello'], messageMs: 3000, background: '#102030', foreground: '#fff', message: 'Loading' };

describe('boot loader producer', () => {
  it('passes the kernel-resolved props through, without the slot type and untilReady', () => {
    expect(loaderProps(slot)).toEqual({ messages: ['Pozdravljeni', 'Hello'], messageMs: 3000, background: '#102030', foreground: '#fff', message: 'Loading' });
  });

  it('refuses a slot that is not a boot loader', () => {
    expect(() => loaderProps({ ...slot, type: 'stack' })).toThrow('not a loading-state');
    expect(() => loaderProps({ ...slot, untilReady: false })).toThrow('not untilReady');
    expect(() => loaderProps(null)).toThrow('not an object');
  });

  it('writes public/boot-loader.html with what the renderer drew for those props', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'boot-loader-'));
    try {
      const seen = [];
      const file = writeBootLoader({ slot, render: (props) => { seen.push(props); return '<div data-orb-boot-static=""></div>'; }, publicDir: path.join(dir, 'public') });
      expect(file).toBe(path.join(dir, 'public', 'boot-loader.html'));
      expect(fs.readFileSync(file, 'utf8')).toBe('<div data-orb-boot-static=""></div>\n');
      expect(seen).toEqual([loaderProps(slot)]);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
