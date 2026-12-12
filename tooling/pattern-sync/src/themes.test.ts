import { describe, expect, it } from 'vitest';
import * as fs from 'node:fs';
import { generateThemeSheets } from './themes.js';

describe('generated theme sheets', () => {
  it('every committed sheet equals the generator output from core/themes/*.json', () => {
    const stale: string[] = [];
    for (const [file, text] of generateThemeSheets()) {
      if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) stale.push(file);
    }
    expect(stale).toEqual([]);
  });
});
