/**
 * Cross-cutting atom-level prop shapes shared across the design system.
 */

import type { AssetUrl, EntityFieldName } from "@almadar/core";
import type { IconInput } from "./Icon";
import type { BadgeVariant } from "./Badge";

/**
 * Canonical semantic color palette.  Values are the Tailwind / CSS-var token
 * names that every component in the design system understands.  Prefer this
 * over a bare `string` for any `color` or `variant` prop.
 */
export type ColorToken =
  | 'primary'
  | 'secondary'
  | 'success'
  | 'warning'
  | 'error'
  | 'muted';

const COLOR_TOKEN_VARS: Record<ColorToken, string> = {
  primary: 'var(--color-primary)',
  secondary: 'var(--color-secondary)',
  success: 'var(--color-success)',
  warning: 'var(--color-warning)',
  error: 'var(--color-error)',
  muted: 'var(--color-muted)',
};

export function isColorToken(value: string): value is ColorToken {
  return Object.prototype.hasOwnProperty.call(COLOR_TOKEN_VARS, value);
}

/** A palette token's CSS variable, or the raw CSS color value passed through. */
export function resolveColorToken(color: ColorToken | string): string {
  return isColorToken(color) ? COLOR_TOKEN_VARS[color] : color;
}

/**
 * Concrete error-state shape read by display components (`error.message`,
 * occasionally `error.stack`). Structurally assignable from the global `Error`,
 * so existing call sites passing an `Error` keep working — this just gives the
 * pattern extractor a readable field schema instead of the opaque `Error` global.
 */
export type UiError = {
  message: string;
  name?: string;
  code?: string;
  stack?: string;
};

/**
 * A labelled link/CTA used by marketing molecules (HeroSection, CTABanner,
 * PricingCard) for their primary/secondary call-to-action props.
 */
export type LinkAction = {
  label: string;
  href: string;
};

/** An image with its required alt text. */
export type ImageSource = {
  src: AssetUrl;
  alt: string;
};

/** A 2D point in canvas/layout coordinates. */
export type Point = {
  x: number;
  y: number;
};

/** A 2D rectangle in canvas coordinates (`w`/`h` = width/height). */
export type Rect = {
  x: number;
  y: number;
  w: number;
  h: number;
};

/** A badge colour a field's `colorMap` may name (`destructive` is the shadcn alias of `danger`). */
export type BadgeColor = BadgeVariant | 'destructive';

/** How a display field renders: `h3`/`h4` is the record's title, `badge` a
 *  status pill, `progress` a progress bar, `body` a prose block. */
export type DisplayFieldVariant = 'h3' | 'h4' | 'h5' | 'h6' | 'icon' | 'overline' | 'avatar' | 'body' | 'caption' | 'badge' | 'small' | 'progress';

/** How a display field's value is formatted. */
export type DisplayFieldFormat = 'date' | 'time' | 'datetime' | 'currency' | 'number' | 'boolean' | 'percent';

/**
 * One field of a record shown by a data display (DataGrid, DataList, List,
 * CardGrid, DetailPanel, Timeline). Every slot a field fills — title, badge,
 * progress, date — is declared here; nothing is inferred from its name or value.
 */
export interface DisplayField {
  /** Entity field name (dot-notation supported) */
  name: EntityFieldName;
  /** Display label (the `name` as written if omitted) */
  label?: string;
  /** Icon shown beside the field */
  icon?: IconInput;
  /** Rendering variant */
  variant?: DisplayFieldVariant;
  /** Value format */
  format?: DisplayFieldFormat;
  /** Badge colour per exact value (for `variant: 'badge'`); unmapped values are neutral */
  colorMap?: Readonly<Record<string, BadgeColor>>;
  /** Display text per exact value (e.g. `in_progress` → "In progress"); unmapped values show as stored */
  labels?: Readonly<Record<string, string>>;
  /** Icon per exact value (for `variant: 'badge'`), shown beside the text; unmapped values show no icon */
  iconMap?: Readonly<Record<string, string>>;
  /** What an empty value shows. Defaults to "—" for number/currency/percent fields; other fields show nothing. */
  emptyValue?: string;
  /** Also show `emptyValue` (or "—") when a numeric value is exactly zero */
  emptyOnZero?: boolean;
  /** `negative` paints a numeric value red only when it is below zero */
  tone?: 'negative';
}
