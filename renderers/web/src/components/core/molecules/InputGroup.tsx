/**
 * InputGroup Molecule Component
 *
 * A component for grouping input with addons (icons, buttons, text).
 * Uses Input, Button, Icon, and Typography atoms.
 */

import React from "react";
import type { A11yProps, EventEmit, ClassString } from "@almadar/core";
import type { LucideIcon } from "lucide-react";
import { Input, type InputProps } from '../../../core';
import { Icon } from '../../../core';
import { Typography } from '../../../core';
import { cn } from '../../../core';
import { useEventBus } from '../../../core';
import { SuggestionListbox, suggestionKey, type InputSuggestion } from '../../../core/lib/suggestionList';

export interface InputGroupProps extends Omit<
  InputProps,
  "icon" | "iconRight" | keyof A11yProps
>, A11yProps {
  /**
   * Left addon (icon, button, or text)
   */
  leftAddon?: React.ReactNode | LucideIcon;

  /**
   * Right addon (icon, button, or text)
   */
  rightAddon?: React.ReactNode | LucideIcon;

  /**
   * Additional CSS classes
   */
  className?: ClassString;

  /**
   * Suggestions to offer while the viewer types, such as the people an @ in a message box can name; the program
   * narrows them to what was typed. While the list shows, the first one is highlighted, arrows move the highlight,
   * Enter or a click picks it, and Escape closes the list until the text changes.
   */
  suggestions?: readonly InputSuggestion[];

  /** Emitted as UI:{suggestionEvent} with `{ value, label }` when the viewer picks a suggestion. */
  suggestionEvent?: EventEmit<{ value: string; label: string }>;

  /**
   * Where the suggestion list opens: under the box, or above it for a box at the bottom of the screen.
   * @default "bottom"
   */
  suggestionsPlacement?: "bottom" | "top";
}

export const InputGroup: React.FC<InputGroupProps> = ({
  leftAddon,
  rightAddon,
  className: groupClassName,
  suggestions,
  suggestionEvent,
  suggestionsPlacement = "bottom",
  ...inputProps
}) => {
  const eventBus = useEventBus();
  const listId = React.useId();
  const [listOpen, setListOpen] = React.useState(true);
  const [active, setActive] = React.useState(0);
  const shown = suggestions ?? [];
  const shownKey = shown.map((s) => s.value).join("\u0000");
  React.useEffect(() => {
    setActive(0);
  }, [shownKey]);
  React.useEffect(() => {
    setListOpen(true);
  }, [inputProps.value]);
  const listVisible = listOpen && shown.length > 0;
  const pick = (suggestion: InputSuggestion) => {
    setListOpen(false);
    if (suggestionEvent) {
      eventBus.emit(`UI:${suggestionEvent}`, { value: suggestion.value, label: suggestion.label });
    }
  };
  const onKeyDownCapture = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!listVisible) return;
    const consumed = suggestionKey(e.key, shown.length, active, setActive, () => pick(shown[active]), () => setListOpen(false));
    if (consumed) {
      e.preventDefault();
      e.stopPropagation();
    }
  };
  const comboboxProps = suggestions !== undefined
    ? {
        role: "combobox",
        "aria-autocomplete": "list" as const,
        "aria-expanded": listVisible,
        "aria-controls": listId,
        ...(listVisible ? { "aria-activedescendant": `${listId}-${active}` } : {}),
      }
    : {};
  const { className: inputClassName, ...restInputProps } =
    inputProps as InputProps & { className?: string };
  const renderAddon = (
    addon: React.ReactNode | LucideIcon,
    position: "left" | "right",
  ) => {
    if (!addon) return null;

    // Check if it's a LucideIcon
    if (typeof addon === "function" || (typeof addon === "object" && addon !== null && "render" in (addon as object))) {
      return (
        <div
          className={cn(
            "flex items-center justify-center px-3",
            "bg-muted",
            "border border-border",
            position === "left"
              ? "rounded-l-interactive border-r-0"
              : "rounded-r-interactive border-l-0",
          )}
        >
          <Icon icon={addon as LucideIcon} size="sm" />
        </div>
      );
    }

    // Text or other content (buttons removed)
    return (
      <div
        className={cn(
          "flex items-center justify-center px-3",
          "bg-muted",
          "border border-border",
          "text-foreground",
          position === "left"
            ? "rounded-l-interactive border-r-0"
            : "rounded-r-interactive border-l-0",
        )}
      >
        {typeof addon === "string" ? (
          <Typography variant="small">{addon}</Typography>
        ) : (
          addon
        )}
      </div>
    );
  };

  return (
    <div className={cn("relative flex items-stretch", groupClassName)} onKeyDownCapture={onKeyDownCapture}>
      {leftAddon && renderAddon(leftAddon, "left")}

      <div className="flex-1">
        <Input
          {...restInputProps}
          {...comboboxProps}
          className={cn(
            leftAddon ? "rounded-l-none" : "",
            rightAddon ? "rounded-r-none" : "",
            inputClassName,
          )}
        />
      </div>

      {rightAddon && renderAddon(rightAddon, "right")}
      {listVisible && (
        <SuggestionListbox id={listId} suggestions={shown} active={active} placement={suggestionsPlacement} onPick={pick} onHover={setActive} />
      )}
    </div>
  );
};

InputGroup.displayName = "InputGroup";
