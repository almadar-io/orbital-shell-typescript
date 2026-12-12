'use client';
/**
 * GradientDivider Molecule Component
 *
 * A horizontal line that fades from transparent at edges to primary color at center.
 * Used between major sections for visual separation without hard background-color breaks.
 */

import type { A11yProps, ClassString } from '@almadar/core';
import React from 'react';
import { cn, resolveColorToken } from '../../../core';
import { Box } from '../../../core';
import type { ColorToken } from '../../../core';

import { domPassthrough } from '../../../core';
export interface GradientDividerProps extends A11yProps {
  /** Semantic palette token or a raw CSS color value. Defaults to 'primary'. */
  color?: ColorToken | string;
  /** Additional class names */
  className?: ClassString;
}

export const GradientDivider: React.FC<GradientDividerProps> = ({
  color,
  className,
  ...rest
}) => {
  const centerColor = color
    ? resolveColorToken(color)
    : 'var(--color-primary)';

  return (
    <Box
      {...domPassthrough(rest)}
      className={cn('w-full h-px', className)}
      style={{
        background: `linear-gradient(to right, transparent, ${centerColor}, transparent)`,
      }}
    />
  );
};

GradientDivider.displayName = 'GradientDivider';
