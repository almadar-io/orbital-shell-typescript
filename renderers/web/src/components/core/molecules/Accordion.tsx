'use client';
/**
 * Accordion Molecule Component
 *
 * A collapsible content component with single or multiple open items.
 * Uses Button, Icon, Typography, and Divider atoms.
 */

import React, { useState } from "react";
import type { EventEmit, A11yProps, ClassString } from "@almadar/core";

import { Icon } from '../../../core';
import { Typography } from '../../../core';

import { cn } from '../../../core';
import { useEventBus } from '../../../core';
import { useContentSurface } from '../../../core';
import type { SurfaceMode } from '@almadar/core';

import { domPassthrough } from '../../../core';
export interface AccordionItem {
  /**
   * Item ID (auto-generated from header/title if not provided)
   */
  id?: string;

  /**
   * Item header/title
   */
  header?: React.ReactNode;

  /**
   * Alias for header (pattern compatibility)
   */
  title?: React.ReactNode;

  /**
   * Item content
   */
  content: React.ReactNode;

  /**
   * Disable item
   */
  disabled?: boolean;

  /**
   * Default open state
   */
  defaultOpen?: boolean;
}

export interface AccordionProps extends A11yProps {
  /**
   * Accordion items
   */
  items: AccordionItem[];

  /**
   * Allow multiple items open at once
   * @default false
   */
  multiple?: boolean;

  /**
   * Default open items (IDs)
   */
  defaultOpenItems?: string[];

  /**
   * Default open items by index (pattern compatibility)
   */
  defaultOpen?: number[];

  /**
   * Controlled open items (IDs)
   */
  openItems?: string[];

  /**
   * Callback when item opens/closes
   */
  onItemToggle?: (itemId: string, isOpen: boolean) => void;

  /** Content surface: `auto` paints the theme's surface behind this block unless it already sits on one (a card, dialog or another block); `none` opts out. */
  surface?: SurfaceMode;

  /**
   * Additional CSS classes
   */
  className?: ClassString;

  /** Declarative toggle event — emits UI:{toggleEvent} with { itemId, isOpen } */
  toggleEvent?: EventEmit<{ itemId: string; isOpen: boolean }>;
}

// Helper to generate ID from header/title content
function generateItemId(item: AccordionItem, index: number): string {
  if (item.id) return item.id;
  const headerText = item.header ?? item.title;
  if (typeof headerText === "string") {
    return `accordion-${headerText.toLowerCase().replace(/\s+/g, "-")}-${index}`;
  }
  return `accordion-item-${index}`;
}

// Normalize item to ensure id and header are set
function normalizeItem(
  item: AccordionItem,
  index: number,
): AccordionItem & { id: string; header: React.ReactNode } {
  return {
    ...item,
    id: generateItemId(item, index),
    header: item.header ?? item.title ?? "",
  };
}

export const Accordion: React.FC<AccordionProps> = ({
  items,
  multiple = false,
  defaultOpenItems,
  defaultOpen,
  openItems: controlledOpenItems,
  onItemToggle,
  className,
  toggleEvent,
  surface = 'auto',
  ...rest
}) => {
  const contentSurface = useContentSurface(surface);
  const eventBus = useEventBus();
  // Normalize items to ensure id and header are always present
  const normalizedItems = items.map((item, index) =>
    normalizeItem(item, index),
  );

  // Resolve default open items - prefer defaultOpenItems (string IDs), fall back to defaultOpen (indices)
  const resolveDefaultOpen = (): string[] => {
    if (defaultOpenItems) return defaultOpenItems;
    if (defaultOpen) {
      return defaultOpen
        .filter((index) => index >= 0 && index < normalizedItems.length)
        .map((index) => normalizedItems[index].id);
    }
    return normalizedItems
      .filter((item) => item.defaultOpen)
      .map((item) => item.id);
  };

  const [internalOpenItems, setInternalOpenItems] = useState<Set<string>>(
    new Set(resolveDefaultOpen()),
  );

  const openItemsSet = controlledOpenItems
    ? new Set(controlledOpenItems)
    : internalOpenItems;

  const handleToggle = (itemId: string) => {
    const isOpen = openItemsSet.has(itemId);
    const newOpenItems = new Set(openItemsSet);

    if (isOpen) {
      newOpenItems.delete(itemId);
    } else {
      if (!multiple) {
        newOpenItems.clear();
      }
      newOpenItems.add(itemId);
    }

    if (controlledOpenItems === undefined) {
      setInternalOpenItems(newOpenItems);
    }

    onItemToggle?.(itemId, !isOpen);
    if (toggleEvent) eventBus.emit(`UI:${toggleEvent}`, { itemId, isOpen: !isOpen });
  };

  return contentSurface.provide(
    <div
      {...domPassthrough(rest)}
      className={cn("w-full divide-y divide-border", contentSurface.className && cn(contentSurface.className, "overflow-hidden"), className)}
    >
      {normalizedItems.map((item) => {
        const isOpen = openItemsSet.has(item.id);
        const isDisabled = item.disabled;

        return (
          <div key={item.id}>
            <div className="overflow-hidden">
              <button
                type="button"
                onClick={() => !isDisabled && handleToggle(item.id)}
                disabled={isDisabled}
                className={cn(
                  "w-full flex items-center justify-between px-4 py-3",
                  "hover:bg-muted",
                  "transition-colors duration-fast",
                  "focus:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  "disabled:opacity-50 disabled:cursor-not-allowed",
                  isOpen && "bg-muted font-bold",
                )}
                aria-expanded={isOpen}
                aria-controls={`accordion-content-${item.id}`}
              >
                <div className="flex-1 text-left">
                  {typeof item.header === "string" ? (
                    <Typography variant="body" weight="medium">
                      {item.header}
                    </Typography>
                  ) : (
                    item.header
                  )}
                </div>
                <Icon
                  name="chevron-down"
                  size="sm"
                  className={cn(
                    "transition-transform duration-fast",
                    isOpen && "transform rotate-180",
                  )}
                />
              </button>

              {isOpen && (
                <div
                  id={`accordion-content-${item.id}`}
                  className="px-4 py-3 border-t-heavy border-border"
                >
                  {item.content}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>,
  );
};

Accordion.displayName = "Accordion";
