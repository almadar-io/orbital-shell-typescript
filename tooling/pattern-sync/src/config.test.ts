import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { describe, expect, it } from 'vitest';
import { REPO_ROOT, resolveRepoRoot } from './config.js';

describe('pattern-sync output root', () => {
  it('accepts its own checkout', () => {
    expect(resolveRepoRoot(REPO_ROOT)).toBe(REPO_ROOT);
  });

  it('refuses another checkout before writing generated files', () => {
    expect(() => resolveRepoRoot(dirname(REPO_ROOT))).toThrow('pattern-sync refused output root');
  });
});

describe('pattern-sync argv', () => {
  it('prints usage for --help without scanning or writing', () => {
    const run = spawnSync('npx', ['tsx', 'src/index.ts', '--help'], { cwd: dirname(dirname(fileURLToPath(import.meta.url))), encoding: 'utf-8' });
    expect(run.status).toBe(0);
    expect(run.stdout).toContain('usage: pattern-sync');
    expect(run.stdout).not.toContain('parsed');
  });

  it('refuses an unknown argument before scanning', () => {
    const run = spawnSync('npx', ['tsx', 'src/index.ts', '--bogus'], { cwd: dirname(dirname(fileURLToPath(import.meta.url))), encoding: 'utf-8' });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('unknown argument: --bogus');
  });
});
