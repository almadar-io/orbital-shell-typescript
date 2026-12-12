/**
 * The producer of `public/boot-loader.html` (G-CROSS-1056): the program's declared boot loader, which the kernel
 * evaluated, drawn once to static HTML by the shell's own `renderBootLoaderHtml`. The shell only paints: every prop
 * (messages in the default locale, colours, timing, image) arrives resolved from the program.
 */
import fs from 'node:fs';
import path from 'node:path';

export const BOOT_LOADER_FILE = 'boot-loader.html';

/** The `LoadingState` props of a declared boot loader: the kernel's resolved `loading-state` slot content, `untilReady` set. */
export function loaderProps(slot) {
  if (slot === null || typeof slot !== 'object' || Array.isArray(slot)) throw new Error('the declared loader is not an object of props');
  const { type, untilReady, ...props } = slot;
  if (type !== 'loading-state') throw new Error(`the declared loader is a ${JSON.stringify(type)}, not a loading-state`);
  if (untilReady !== true) throw new Error('the declared loading-state is not untilReady, so it is not a boot loader');
  return props;
}

/** Writes `<publicDir>/boot-loader.html` from the declared loader `slot` with `render` (`renderBootLoaderHtml`); returns its path. */
export function writeBootLoader({ slot, render, publicDir }) {
  const html = render(loaderProps(slot));
  fs.mkdirSync(publicDir, { recursive: true });
  const file = path.join(publicDir, BOOT_LOADER_FILE);
  fs.writeFileSync(file, `${html}\n`);
  return file;
}
