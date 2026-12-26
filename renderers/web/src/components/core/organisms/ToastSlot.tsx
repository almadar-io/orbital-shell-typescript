'use client';
/**
 * ToastSlot Component
 *
 * Wraps toast slot content in a proper Toast component with positioning.
 * Used by trait-driven pages to display toast UI from render_ui effects.
 *
 * Handles:
 * - Auto-show when content is present
 * - Hides on dismiss or timeout; sends the program no event
 * - Fixed positioning in corner of screen
 */

import React, { useContext, useState } from 'react';
import { Toast, type ToastVariant } from '../molecules/Toast';
import { Box } from '../../../core';
import { ThemedPortal } from '../../../lib/ThemedPortal';
import { SlotContainedContext } from '../../../lib/slotContained';
import { useTranslate } from '../../../core';
import type { UiError } from '../../../core';
import type { A11yProps, ClassString } from '@almadar/core';
import { domPassthrough } from '../../../core';

/** Props extracted from a React element for toast content */
interface ToastElementProps {
  message?: string;
  variant?: ToastVariant;
  title?: string;
}

export interface ToastSlotProps extends Omit<React.AriaAttributes, keyof A11yProps>, A11yProps {
  /** Content to display in the toast (message or ReactNode) */
  children?: React.ReactNode;
  /** Toast variant */
  variant?: ToastVariant;
  /** Toast title */
  title?: string;
  /** Auto-dismiss duration in ms (0 = no auto-dismiss) */
  duration?: number;
  /** Custom class name */
  className?: ClassString;
  /** Loading state indicator */
  isLoading?: boolean;
  /** Error state */
  error?: UiError | null;
  /** Entity name for schema-driven auto-fetch */
  entity?: string;
  /** Source trait name for qualified event emission */
  sourceTrait?: string;
}

/**
 * Extract toast props from children if they have relevant props
 */
function extractToastProps(children: React.ReactNode): {
  message?: string;
  variant?: ToastVariant;
  title?: string;
} {
  if (!React.isValidElement(children)) {
    // If children is a string, use it as message
    if (typeof children === 'string') {
      return { message: children };
    }
    return {};
  }

  const props = children.props as ToastElementProps;
  return {
    message: typeof props.message === 'string' ? props.message : undefined,
    variant: props.variant as ToastVariant | undefined,
    title: typeof props.title === 'string' ? props.title : undefined,
  };
}

/**
 * ToastSlot - Wrapper for toast slot content
 *
 * Automatically shows toast when children are present,
 * and hides it when dismissed (EXEC-RENDER-5).
 */
export const ToastSlot: React.FC<ToastSlotProps> = ({
  children,
  variant: overrideVariant,
  title: overrideTitle,
  duration = 5000,
  className,
  sourceTrait: _sourceTrait,
  ...rest
}) => {
  const { t } = useTranslate();
  const contained = useContext(SlotContainedContext);
  const isVisible = Boolean(children);

  // Extract props from children if not explicitly provided
  const extracted = extractToastProps(children);
  const variant = overrideVariant || extracted.variant || 'info';
  const title = overrideTitle || extracted.title;
  const message = extracted.message || (typeof children === 'string' ? children : '');

  // A dismissed toast stays gone until the program shows a different one.
  const shownKey = isVisible ? JSON.stringify([variant, title, message]) : null;
  const [dismissedKey, setDismissedKey] = useState<string | null>(null);
  if (dismissedKey !== null && dismissedKey !== shownKey) setDismissedKey(null);

  if (shownKey === null || shownKey === dismissedKey) return null;

  // If children is a React element (custom toast content), render it directly
  // Otherwise render a standard Toast with the message
  const isCustomContent = React.isValidElement(children) && !message;

  const toast = (
      <Box {...domPassthrough(rest)} className={contained ? "absolute bottom-4 right-4 z-[1100]" : "fixed bottom-4 right-4 z-[1100]"}>
        {isCustomContent ? (
          children
        ) : (
          <Toast
            variant={variant}
            title={title}
            message={message || t('toast.notification')}
            duration={duration}
            onDismiss={() => setDismissedKey(shownKey)}
            className={className}
          />
        )}
      </Box>
  );
  return contained ? toast : <ThemedPortal>{toast}</ThemedPortal>;
};

ToastSlot.displayName = 'ToastSlot';
