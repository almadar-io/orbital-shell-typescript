/**
 * ThemedPortal — the one way UI leaves the tree (modals, menus, tooltips,
 * slots). The portaled content is wrapped in the theme scope of the place it
 * was rendered from, so it resolves the same CSS variables it would in place,
 * and reads in that place's direction when the document's is another.
 */
import React, { useCallback, useRef, type CSSProperties, type ReactNode, type ReactPortal } from 'react';
import { createPortal } from 'react-dom';
import { filePortalOrigin, useThemeScope, useTranslate } from '../core';
import { Box } from '../core';
import { getOrCreatePortalRoot } from './portalRoot';

export interface ThemedPortalProps {
  children: ReactNode;
  /** Defaults to the shared portal root. */
  container?: HTMLElement;
  /** The element that opened this content: what is drawn here counts as drawn there. */
  opener?: () => Element | null;
}

export function ThemedPortal({ children, container, opener }: ThemedPortalProps): ReactPortal {
  const { theme, mode, vars } = useThemeScope();
  const { locale, direction } = useTranslate();
  const foreign = direction !== (document.documentElement.dir || 'ltr');
  const scoped = theme !== undefined || vars !== undefined || opener !== undefined || foreign;
  const openerRef = useRef(opener);
  openerRef.current = opener;
  const file = useCallback((el: HTMLDivElement | null) => { if (el !== null) filePortalOrigin(el, () => openerRef.current?.() ?? null); }, []);
  return createPortal(
    scoped ? (
      <Box {...(opener === undefined ? {} : { ref: file })} {...(foreign ? { dir: direction, lang: locale } : {})} data-theme={theme} className={mode ? `contents ${mode}` : 'contents'} style={vars as CSSProperties | undefined}>
        {children}
      </Box>
    ) : children,
    container ?? getOrCreatePortalRoot(),
  );
}
