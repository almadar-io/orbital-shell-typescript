import React from 'react';
import { cn } from './cn';
import { Box } from '../atoms/Box';
import { HStack } from '../atoms/Stack';
import { Typography } from '../atoms/Typography';
import { Badge, type BadgeVariant } from '../atoms/Badge';

/** One suggestion a box offers while the viewer types. */
export interface InputSuggestion {
  /** What the viewer reads. */
  label: string;
  /** What a pick carries to the program. */
  value: string;
  /** A quieter second line. */
  description?: string;
  /** A short tag beside the label, such as the kind of record. */
  badge?: string;
  /** The badge colour. */
  badgeVariant?: BadgeVariant;
}

export type SuggestionPlacement = 'bottom' | 'top' | 'inline';

/** Arrow keys move the highlight; Enter picks it; Escape closes. Answers whether the key was consumed. */
export function suggestionKey(
  key: string,
  count: number,
  active: number,
  setActive: (next: number) => void,
  pickActive: () => void,
  close: () => void,
): boolean {
  if (count === 0) return false;
  if (key === 'ArrowDown') { setActive((active + 1) % count); return true; }
  if (key === 'ArrowUp') { setActive(active <= 0 ? count - 1 : active - 1); return true; }
  if (key === 'Escape') { close(); return true; }
  if (key === 'Enter' && active >= 0 && active < count) { pickActive(); return true; }
  return false;
}

export function SuggestionListbox({
  id,
  suggestions,
  active,
  placement,
  onPick,
  onHover,
}: {
  id: string;
  suggestions: readonly InputSuggestion[];
  active: number;
  placement: SuggestionPlacement;
  onPick: (suggestion: InputSuggestion) => void;
  onHover: (index: number) => void;
}): React.ReactElement {
  const floating = 'absolute inset-x-0 z-30 max-h-72 overflow-y-auto rounded-container border-[length:var(--border-width)] border-border bg-card shadow-elevation-popover py-1';
  return (
    <Box
      as="ul"
      id={id}
      role="listbox"
      className={placement === 'inline' ? 'mt-2 py-1' : cn(floating, placement === 'top' ? 'bottom-full mb-1' : 'top-full mt-1')}
    >
      {suggestions.map((suggestion, index) => (
        <Box
          as="li"
          key={suggestion.value}
          id={`${id}-${index}`}
          role="option"
          aria-selected={index === active}
          onMouseDown={(e: React.MouseEvent) => {
            e.preventDefault();
            onPick(suggestion);
          }}
          onMouseEnter={() => onHover(index)}
          className={cn('cursor-pointer px-3', placement === 'inline' ? 'py-3' : 'py-2', index === active ? 'bg-muted' : undefined)}
        >
          <HStack align="center" justify="between" gap="sm">
            <Typography variant="small" weight="medium" className="min-w-0 truncate" data-suggestion-label="">{suggestion.label}</Typography>
            {suggestion.badge ? (
              <Badge size="sm" variant={suggestion.badgeVariant ?? 'neutral'} data-variant={suggestion.badgeVariant ?? 'neutral'} className="shrink-0">
                {suggestion.badge}
              </Badge>
            ) : null}
          </HStack>
          {suggestion.description ? (
            <Typography variant="caption" color="muted" className="line-clamp-1">{suggestion.description}</Typography>
          ) : null}
        </Box>
      ))}
    </Box>
  );
}
