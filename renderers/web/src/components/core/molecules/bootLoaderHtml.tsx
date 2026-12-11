import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { LoadingState, type LoadingStateProps } from './LoadingState';

/** The marker on the static copy of a program's declared boot loader that a served page carries before any script runs; the client keeps it until the live loader or a settled page arrives. */
export const BOOT_STATIC_ATTRIBUTE = 'data-orb-boot-static';

/** The declared boot loader (`LoadingState untilReady`) as static HTML, drawn by the shell's own LoadingState so the page and the live loader share one markup. */
export function renderBootLoaderHtml(props: Omit<LoadingStateProps, 'untilReady'>): string {
  return `<div ${BOOT_STATIC_ATTRIBUTE}="">${renderToStaticMarkup(<LoadingState {...props} untilReady />)}</div>`;
}
