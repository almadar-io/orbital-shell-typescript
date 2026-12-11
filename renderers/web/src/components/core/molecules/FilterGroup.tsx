'use client';
/**
 * FilterGroup Molecule Component
 *
 * A component for filtering entity data. Composes atoms (Button, Select, Badge, HStack)
 * and follows the design system using CSS variables.
 *
 * Implements the Closed Circuit principle:
 * - FilterGroup updates QuerySingleton filters via query prop
 * - FilterGroup emits UI:FILTER events for trait state machines
 * - entity-list/entity-cards read filtered data via query prop
 *
 * Supports Query Singleton pattern via `query` prop for std/Filter behavior.
 */

import React, { useState, useCallback, useEffect, useRef } from "react";
import type { A11yProps, EventEmit, EntityFieldName } from "@almadar/core";
import { domPassthrough } from '../../../core';
import { cn } from '../../../core';
import { Button } from '../../../core';
import { Input } from '../../../core';
import { Select } from '../../../core';
import { Badge } from '../../../core';
import { HStack } from '../../../core';
import { Icon } from '../../../core';
import { RangeSlider } from '../../../core';
import { useEventBus } from '../../../core';
import { useQuerySingleton } from "../../../hooks/useQuerySingleton";
import { useTranslate } from '../../../core';
import { useFormatLocale } from '../../../core';
import { useContainerWidth } from '../../../hooks/useContainerWidth';
import nativeTokens from '../../../core/tokens/native-tokens.json';
import { Popover } from './Popover';
import { DateRangePicker } from './DateRangePicker';

/**
 * Layer 2 visual treatment for the filter-group pattern — orthogonal to the
 * semantic `variant` (which conveys layout / role).
 */
export type FilterGroupLook =
  | "toolbar"
  | "chips"
  | "pills"
  | "popover-trigger"
  | "inline-column-header";

/** Filter definition from schema */
export interface FilterDefinition {
  field: EntityFieldName;
  label: string;
  /** Filter type - 'text' free-text input, 'date' renders a date picker, 'date-range'/'daterange' renders two date pickers, 'number-range'/'numberrange' renders two range sliders */
  filterType?:
    | "text"
    | "select"
    | "toggle"
    | "checkbox"
    | "date"
    | "daterange"
    | "date-range"
    | "numberrange"
    | "number-range";
  /** Alias for filterType (schema compatibility) */
  type?:
    | "text"
    | "select"
    | "toggle"
    | "checkbox"
    | "date"
    | "daterange"
    | "date-range"
    | "numberrange"
    | "number-range";
  /** Options for select/toggle filters */
  options?: readonly string[];
  /** Text shown for an option value; a value with no entry shows itself */
  optionLabels?: Readonly<Record<string, string>>;
  /** Lower bound for numberrange filters */
  min?: number;
  /** Upper bound for numberrange filters */
  max?: number;
  /** Step increment for numberrange filters */
  step?: number;
  /** Shown in the bar itself (the first three primaries); every other filter sits behind the Filters button */
  primary?: boolean;
}

/** Resolve filter type, supporting both filterType and type aliases */
const resolveFilterType = (filter: FilterDefinition) =>
  filter.filterType ?? filter.type;

/**
 * FilterGroup — a panel of filter controls that narrows a collection by field
 * values.
 *
 * @capabilities search refinement panel, facet filters, admin list filters, records filter sidebar, filter chips panel
 */
export interface FilterGroupProps extends A11yProps {
  /** Entity name to filter */
  entity: string;
  /** Filter definitions from schema */
  filters: readonly FilterDefinition[];
  /** Callback when a filter changes - for EntityStore integration */
  onFilterChange?: (field: string, value: string | null) => void;
  /** Callback to clear all filters */
  onClearAll?: () => void;
  /** Additional CSS classes */
  className?: string;
  /** Variant style */
  variant?: "default" | "compact" | "pills" | "vertical";
  /** Show filter icon */
  showIcon?: boolean;
  /**
   * Query singleton binding for state management.
   * When provided, syncs filter state with the query singleton.
   * Example: "@TaskQuery"
   */
  query?: string;
  /** Loading state indicator */
  isLoading?: boolean;
  /** Layer 2 visual treatment — orthogonal to the semantic variant. */
  look?: FilterGroupLook;
  /** Declarative filter event — emits UI:{event} via eventBus on filter change (alongside canonical UI:FILTER) */
  event?: EventEmit<{ entity: string; field: string; value: string; query?: string }>;
  /** Declarative clear event — emits UI:{clearEvent} via eventBus on clear-all (alongside canonical UI:CLEAR_FILTERS) */
  clearEvent?: EventEmit<{ entity: string; query?: string }>;
  /** Text of the chip or option that clears a select filter (for example "All · 6"); empty keeps the localized "All" */
  allLabel?: string;
  /** The values currently applied, one entry per field (std-filter `selections`); the bar follows it, so a re-mounted bar still shows the applied value */
  selections?: readonly { field: string; value: string }[];
}

// Layer 2 look styles target actual form controls (input / select / button)
// inside the per-filter wrappers — wrappers are layout-only with no visible
// chrome, so rounding them is invisible. These selectors descend to the
// controls and adjust shape / background / padding / labels.
const lookStyles: Record<FilterGroupLook, string> = {
  toolbar: "",
  chips:
    "gap-1 [&_input]:rounded-pill [&_select]:rounded-pill [&_button]:rounded-pill [&_input]:!px-3 [&_select]:!px-3 [&_input]:bg-muted [&_select]:bg-muted [&_label]:hidden",
  pills:
    "gap-2 [&_input]:rounded-pill [&_select]:rounded-pill [&_button]:rounded-pill",
  "popover-trigger": "",
  "inline-column-header": "hidden",
};

/**
 * FilterGroup - Renders filter controls for entity data
 * Uses atoms: Button, Select, Badge, HStack
 */
const FilterGroupControls: React.FC<FilterGroupProps> = ({
  entity,
  filters,
  onFilterChange,
  onClearAll,
  className,
  variant = "default",
  showIcon = true,
  query,
  isLoading,
  look = "toolbar",
  event,
  clearEvent,
  allLabel,
  selections,
  ...rest
}) => {
  const { t } = useTranslate();
  const eventBus = useEventBus();
  const queryState = useQuerySingleton(query);

  // Track selected values for each filter (local state for UI)
  // Initialize from query singleton if available
  const [selectedValues, setSelectedValues] = useState<Record<string, string>>(
    () => {
      if (selections) {
        return Object.fromEntries(selections.map((s) => [s.field, s.value]));
      }
      if (queryState?.filters) {
        // Convert query filters to string values for display
        return Object.fromEntries(
          Object.entries(queryState.filters)
            .filter(([_, v]) => v !== null && v !== undefined)
            .map(([k, v]) => [k, String(v)]),
        );
      }
      return {};
    },
  );

  // Sync with query singleton changes
  useEffect(() => {
    if (queryState?.filters) {
      const newValues = Object.fromEntries(
        Object.entries(queryState.filters)
          .filter(([_, v]) => v !== null && v !== undefined)
          .map(([k, v]) => [k, String(v)]),
      );
      setSelectedValues(newValues);
    }
  }, [queryState?.filters]);

  const selectionsKey = selections ? JSON.stringify(selections) : null;
  useEffect(() => {
    if (selections) {
      setSelectedValues(Object.fromEntries(selections.map((s) => [s.field, s.value])));
    }
    // selectionsKey is the by-value identity of selections
  }, [selectionsKey]);

  const handleFilterSelect = useCallback(
    (field: string, value: string | null) => {
      setSelectedValues((prev) => {
        if (value === null || value === "" || value === "all") {
          const next = { ...prev };
          delete next[field];
          return next;
        }
        return { ...prev, [field]: value };
      });

      // Update query singleton if connected
      if (queryState) {
        queryState.setFilter(field, value === "all" ? null : value);
      }

      // Call callback if provided (for backward compat)
      onFilterChange?.(field, value === "all" ? null : value);

      // Emit UI:FILTER event for closed circuit. 'all' is encoded as empty
      // string so the bus payload matches std-filter's `value : string!`
      // contract; std-browse REFETCH_FILTER short-circuits on '' to mean
      // 'no filter applied'.
      const payload = {
        entity,
        field,
        value: value === "all" || value === null ? "" : value,
        ...(query !== undefined ? { query } : {}),
      };
      // Declarative configured event first (SearchInput's dual-emit shape):
      // cross-trait listeners route the configured name; the canonical
      // UI:FILTER below always drives the owning trait's own machine. A knob
      // left at the canonical default emits once, not twice.
      if (event && event !== "FILTER") {
        eventBus.emit(`UI:${event}`, payload);
      }
      eventBus.emit("UI:FILTER", payload);
    },
    [onFilterChange, queryState, eventBus, entity, query, event],
  );

  const handleClearAll = useCallback(() => {
    setSelectedValues({});

    // Update query singleton if connected
    if (queryState) {
      queryState.clearFilters();
    }

    // Call callback if provided (for backward compat)
    onClearAll?.();

    // Emit UI:CLEAR_FILTERS event for closed circuit
    if (clearEvent && clearEvent !== "CLEAR_FILTERS") {
      eventBus.emit(`UI:${clearEvent}`, { entity, ...(query !== undefined ? { query } : {}) });
    }
    eventBus.emit("UI:CLEAR_FILTERS", { entity, ...(query !== undefined ? { query } : {}) });
  }, [onClearAll, queryState, eventBus, entity, query, clearEvent]);

  const activeFilterCount = Object.keys(selectedValues).length;

  // Pills variant - horizontal toggle buttons
  if (variant === "pills") {
    return (
      <HStack
        gap="md"
        align="center"
        className={cn("flex-nowrap overflow-x-auto max-w-full", lookStyles[look], className)}
        {...domPassthrough(rest)}
      >
        {showIcon && (
          <Icon name="filter" className="h-4 w-4 shrink-0 text-muted-foreground" />
        )}
        {filters.map((filter) => (
          <HStack key={filter.field} gap="xs" align="center" className="shrink-0">
            <span className="text-sm font-medium text-muted-foreground whitespace-nowrap">
              {filter.label}:
            </span>
            <HStack
              gap="none"
              className="rounded-interactive overflow-hidden border-[length:var(--border-width)] border-border shrink-0"
            >
              <button
                type="button"
                onClick={() => handleFilterSelect(filter.field, null)}
                aria-pressed={!selectedValues[filter.field]}
                className={cn(
                  "px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-all duration-fast",
                  !selectedValues[filter.field]
                    ? "bg-primary text-primary-foreground"
                    : "bg-card text-muted-foreground hover:bg-muted",
                )}
              >
                {allLabel || t('filterGroup.all')}
              </button>
              {filter.options?.map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => handleFilterSelect(filter.field, option)}
                  aria-pressed={selectedValues[filter.field] === option}
                  className={cn(
                    "px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-all duration-fast",
                    "border-l-[length:var(--border-width)] border-border",
                    selectedValues[filter.field] === option
                      ? "bg-primary text-primary-foreground"
                      : "bg-card text-muted-foreground hover:bg-muted",
                  )}
                >
                  {filter.optionLabels?.[option] ?? option}
                </button>
              ))}
            </HStack>
          </HStack>
        ))}

        {/* Clear all button */}
        {activeFilterCount > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={handleClearAll}
            leftIcon="x"
            className="shrink-0"
          >
            {t('filterGroup.clear')}
          </Button>
        )}
      </HStack>
    );
  }

  // Vertical variant - stacked filters for sidebars
  if (variant === "vertical") {
    return (
      <div className={cn("flex flex-col gap-4", lookStyles[look], className)} {...domPassthrough(rest)}>
        {showIcon && (
          <div className="flex items-center gap-2 text-muted-foreground">
            <Icon name="filter" className="h-4 w-4" />
            <span className="text-sm font-bold uppercase tracking-wide">
              {t('filterGroup.filters')}
            </span>
          </div>
        )}
        {filters.map((filter) => (
          <div key={filter.field} className="flex flex-col gap-1">
            <label className="text-xs font-bold text-muted-foreground uppercase tracking-wide">
              {filter.label}
            </label>
            {resolveFilterType(filter) === "date" ? (
              <Input
                type="date"
                value={selectedValues[filter.field] || ""}
                onChange={(e) =>
                  handleFilterSelect(filter.field, e.target.value || null)
                }
                clearable
                onClear={() => handleFilterSelect(filter.field, null)}
              />
            ) : resolveFilterType(filter) === "daterange" ||
              resolveFilterType(filter) === "date-range" ? (
              <div className="flex flex-col gap-2">
                <Input
                  type="date"
                  value={selectedValues[`${filter.field}_from`] || ""}
                  onChange={(e) =>
                    handleFilterSelect(
                      `${filter.field}_from`,
                      e.target.value || null,
                    )
                  }
                  placeholder={t('filterGroup.from')}
                  clearable
                  onClear={() =>
                    handleFilterSelect(`${filter.field}_from`, null)
                  }
                />
                <Input
                  type="date"
                  value={selectedValues[`${filter.field}_to`] || ""}
                  onChange={(e) =>
                    handleFilterSelect(
                      `${filter.field}_to`,
                      e.target.value || null,
                    )
                  }
                  placeholder={t('filterGroup.to')}
                  clearable
                  onClear={() => handleFilterSelect(`${filter.field}_to`, null)}
                />
              </div>
            ) : resolveFilterType(filter) === "numberrange" ||
              resolveFilterType(filter) === "number-range" ? (
              <div className="flex flex-col gap-2">
                <RangeSlider
                  min={filter.min ?? 0}
                  max={filter.max ?? 100}
                  step={filter.step ?? 1}
                  value={Number(
                    selectedValues[`${filter.field}_min`] ?? filter.min ?? 0,
                  )}
                  onChange={(v) =>
                    handleFilterSelect(`${filter.field}_min`, String(v))
                  }
                  showTooltip
                  aria-label={t('filterGroup.from')}
                />
                <RangeSlider
                  min={filter.min ?? 0}
                  max={filter.max ?? 100}
                  step={filter.step ?? 1}
                  value={Number(
                    selectedValues[`${filter.field}_max`] ?? filter.max ?? 100,
                  )}
                  onChange={(v) =>
                    handleFilterSelect(`${filter.field}_max`, String(v))
                  }
                  showTooltip
                  aria-label={t('filterGroup.to')}
                />
              </div>
            ) : resolveFilterType(filter) === "text" ? (
              <Input
                value={selectedValues[filter.field] || ""}
                onChange={(e) =>
                  handleFilterSelect(filter.field, e.target.value || null)
                }
                placeholder={filter.label}
                clearable
                onClear={() => handleFilterSelect(filter.field, null)}
              />
            ) : (
              <Select
                aria-label={filter.label}
                value={selectedValues[filter.field] || "all"}
                onValueChange={(v) =>
                  handleFilterSelect(filter.field, v as string)
                }
                options={[
                  { value: "all", label: allLabel || t('filterGroup.all') },
                  ...(filter.options?.map((opt) => ({
                    value: opt,
                    label: filter.optionLabels?.[opt] ?? opt,
                  })) || []),
                ]}
              />
            )}
          </div>
        ))}
        {activeFilterCount > 0 && (
          <Button
            variant="ghost"
            size="sm"
            onClick={handleClearAll}
            leftIcon="x"
            className="self-start"
          >
            {t('filterGroup.clearAll')}
          </Button>
        )}
      </div>
    );
  }

  // Compact variant - smaller selects inline
  if (variant === "compact") {
    return (
      <HStack
        gap="sm"
        align="center"
        className={cn("flex-wrap", lookStyles[look], className)}
        {...domPassthrough(rest)}
      >
        {showIcon && (
          <Icon name="filter" className="h-4 w-4 text-muted-foreground" />
        )}
        {filters.map((filter) => (
          <div key={filter.field} className="min-w-[120px]">
            {resolveFilterType(filter) === "date" ? (
              <Input
                type="date"
                value={selectedValues[filter.field] || ""}
                onChange={(e) =>
                  handleFilterSelect(filter.field, e.target.value || null)
                }
                clearable
                onClear={() => handleFilterSelect(filter.field, null)}
                className="text-sm"
              />
            ) : resolveFilterType(filter) === "daterange" ||
              resolveFilterType(filter) === "date-range" ? (
              <HStack gap="xs" align="center">
                <Input
                  type="date"
                  value={selectedValues[`${filter.field}_from`] || ""}
                  onChange={(e) =>
                    handleFilterSelect(
                      `${filter.field}_from`,
                      e.target.value || null,
                    )
                  }
                  className="text-sm min-w-[100px]"
                />
                <span className="text-muted-foreground">-</span>
                <Input
                  type="date"
                  value={selectedValues[`${filter.field}_to`] || ""}
                  onChange={(e) =>
                    handleFilterSelect(
                      `${filter.field}_to`,
                      e.target.value || null,
                    )
                  }
                  className="text-sm min-w-[100px]"
                />
              </HStack>
            ) : resolveFilterType(filter) === "numberrange" ||
              resolveFilterType(filter) === "number-range" ? (
              <HStack gap="xs" align="center">
                <RangeSlider
                  min={filter.min ?? 0}
                  max={filter.max ?? 100}
                  step={filter.step ?? 1}
                  value={Number(
                    selectedValues[`${filter.field}_min`] ?? filter.min ?? 0,
                  )}
                  onChange={(v) =>
                    handleFilterSelect(`${filter.field}_min`, String(v))
                  }
                  className="min-w-[100px]"
                  aria-label={t('filterGroup.from')}
                />
                <span className="text-muted-foreground">-</span>
                <RangeSlider
                  min={filter.min ?? 0}
                  max={filter.max ?? 100}
                  step={filter.step ?? 1}
                  value={Number(
                    selectedValues[`${filter.field}_max`] ?? filter.max ?? 100,
                  )}
                  onChange={(v) =>
                    handleFilterSelect(`${filter.field}_max`, String(v))
                  }
                  className="min-w-[100px]"
                  aria-label={t('filterGroup.to')}
                />
              </HStack>
            ) : resolveFilterType(filter) === "text" ? (
              <Input
                value={selectedValues[filter.field] || ""}
                onChange={(e) =>
                  handleFilterSelect(filter.field, e.target.value || null)
                }
                placeholder={filter.label}
                clearable
                onClear={() => handleFilterSelect(filter.field, null)}
                className="text-sm"
              />
            ) : (
              <Select
                aria-label={filter.label}
                value={selectedValues[filter.field] || "all"}
                onValueChange={(v) =>
                  handleFilterSelect(filter.field, v as string)
                }
                options={[
                  { value: "all", label: t('filterGroup.allOf', { label: filter.label }) },
                  ...(filter.options?.map((opt) => ({
                    value: opt,
                    label: filter.optionLabels?.[opt] ?? opt,
                  })) || []),
                ]}
                className="text-sm"
              />
            )}
          </div>
        ))}

        {/* Active filter badges */}
        {activeFilterCount > 0 && (
          <>
            {Object.entries(selectedValues).map(([field, value]) => {
              const filterDef = filters.find((f) => f.field === field);
              return (
                <Badge
                  key={field}
                  variant="primary"
                  size="md"
                  className="cursor-pointer"
                  onClick={() => handleFilterSelect(field, null)}
                >
                  {filterDef?.label}: {filterDef?.optionLabels?.[value] ?? value}
                  <Icon name="x" className="ml-1 h-3 w-3" />
                </Badge>
              );
            })}
            <Button variant="ghost" size="sm" onClick={handleClearAll}>
              {t('filterGroup.clearAll')}
            </Button>
          </>
        )}
      </HStack>
    );
  }

  // Default variant: the page's primary filters inline, the rest behind one
  // Filters button, active filters as removable chips under the bar.
  return (
    <FilterToolbar
      filters={filters}
      selectedValues={selectedValues}
      onSelect={handleFilterSelect}
      onClearAll={handleClearAll}
      allLabel={allLabel}
      activeFilterCount={activeFilterCount}
      chipLook={look === "chips"}
      className={cn(lookStyles[look], className)}
      rest={domPassthrough(rest)}
    />
  );
};

FilterGroupControls.displayName = "FilterGroupControls";

const isDateRange = (filter: FilterDefinition) => {
  const kind = resolveFilterType(filter);
  return kind === "daterange" || kind === "date-range";
};

const isNumberRange = (filter: FilterDefinition) => {
  const kind = resolveFilterType(filter);
  return kind === "numberrange" || kind === "number-range";
};

/** The selection keys one filter writes: a range writes its two bounds. */
const keysOf = (filter: FilterDefinition): readonly string[] =>
  isDateRange(filter)
    ? [`${filter.field}_from`, `${filter.field}_to`]
    : isNumberRange(filter)
      ? [`${filter.field}_min`, `${filter.field}_max`]
      : [filter.field];

/** Below the md breakpoint of its own container, the bar puts every filter behind the button. */
const NARROW_BAR_PX = nativeTokens.breakpoints.md;

/** At most this many primary filters sit in the bar (UI guidelines §2 Hick); later primaries go behind the button. */
const MAX_INLINE_FILTERS = 3;

interface FilterToolbarProps {
  filters: readonly FilterDefinition[];
  selectedValues: Record<string, string>;
  onSelect: (field: string, value: string | null) => void;
  onClearAll: () => void;
  allLabel?: string;
  activeFilterCount: number;
  /** Select filters draw as removable "Label: value" chips on one scrolling line */
  chipLook?: boolean;
  className?: string;
  rest: ReturnType<typeof domPassthrough>;
}

const FilterToolbar: React.FC<FilterToolbarProps> = ({
  filters,
  selectedValues,
  onSelect,
  onClearAll,
  allLabel,
  activeFilterCount,
  chipLook = false,
  className,
  rest,
}) => {
  const { t } = useTranslate();
  const barRef = useRef<HTMLDivElement>(null);
  const width = useContainerWidth(barRef);
  const [panelOpen, setPanelOpen] = useState(false);
  const narrow = !chipLook && width !== null && width > 0 && width < NARROW_BAR_PX;
  const isChip = (f: FilterDefinition) => chipLook && !isDateRange(f) && !isNumberRange(f) && resolveFilterType(f) !== "date" && resolveFilterType(f) !== "text";
  const chipFilters = filters.filter(isChip);
  const inline = chipLook ? [] : narrow ? [] : filters.filter((f) => f.primary === true).slice(0, MAX_INLINE_FILTERS);
  const behind = filters.filter((f) => !inline.includes(f) && !chipFilters.includes(f));
  const behindActive = behind.filter((f) => keysOf(f).some((k) => selectedValues[k] !== undefined)).length;

  const chips = filters.flatMap((filter) =>
    isDateRange(filter)
      ? selectedValues[`${filter.field}_from`] !== undefined || selectedValues[`${filter.field}_to`] !== undefined
        ? [{ key: filter.field, label: filter.label, shown: null as string | null, filter }]
        : []
      : keysOf(filter)
          .filter((k) => selectedValues[k] !== undefined)
          .map((k) => ({ key: k, label: filter.label, shown: filter.optionLabels?.[selectedValues[k]] ?? selectedValues[k], filter })),
  );

  return (
    <div ref={barRef} className={cn("w-full", className)} {...rest}>
      <HStack gap="sm" align="center" className={chipLook ? "flex-nowrap overflow-x-auto" : "flex-wrap"} data-testid="filter-bar">
        {chipFilters.map((filter) => (
          <FilterChipSelect key={filter.field} filter={filter} value={selectedValues[filter.field]} onSelect={onSelect} allLabel={allLabel} />
        ))}
        {chipLook && activeFilterCount > 0 && (
          <Button variant="ghost" size="sm" onClick={onClearAll} className="shrink-0" data-testid="filter-clear">
            {t('filterGroup.clear')}
          </Button>
        )}
        {inline.map((filter) => (
          <FilterField key={filter.field} filter={filter} selectedValues={selectedValues} onSelect={onSelect} allLabel={allLabel} layout="inline" />
        ))}
        {behind.length > 0 && (
          <Popover
            position="bottom"
            showArrow={false}
            open={panelOpen}
            onOpenChange={setPanelOpen}
            content={
              <div className="flex flex-col gap-4 min-w-[min(theme(minWidth.modal-sm),100%)]" data-testid="filter-panel">
                {behind.map((filter) => (
                  <FilterField key={filter.field} filter={filter} selectedValues={selectedValues} onSelect={onSelect} allLabel={allLabel} layout="stacked" />
                ))}
                {behindActive > 0 && (
                  <Button variant="ghost" size="sm" onClick={onClearAll} leftIcon="x" className="self-start">
                    {t('filterGroup.clearAll')}
                  </Button>
                )}
              </div>
            }
          >
            <Button
              variant={behindActive > 0 ? "secondary" : "ghost"}
              size="sm"
              leftIcon="sliders-horizontal"
              aria-haspopup="dialog"
              aria-expanded={panelOpen}
            >
              <HStack gap="xs" align="center">
                <span>{inline.length > 0 ? t('filterGroup.moreFilters') : t('filterGroup.filters')}</span>
                {behindActive > 0 && <Badge variant="primary" size="sm">{behindActive}</Badge>}
              </HStack>
            </Button>
          </Popover>
        )}
      </HStack>
      {!chipLook && chips.length > 0 && (
        <HStack gap="sm" align="center" className="flex-wrap mt-2" data-testid="active-filter-pills">
          {chips.map((chip) => (
            <ActiveFilterChip
              key={chip.key}
              label={chip.label}
              shown={chip.shown ?? <RangeText from={selectedValues[`${chip.filter.field}_from`]} to={selectedValues[`${chip.filter.field}_to`]} />}
              ariaValue={chip.shown ?? `${selectedValues[`${chip.filter.field}_from`] ?? ""} – ${selectedValues[`${chip.filter.field}_to`] ?? ""}`}
              onRemove={() => {
                if (chip.shown === null) {
                  onSelect(`${chip.filter.field}_from`, null);
                  onSelect(`${chip.filter.field}_to`, null);
                } else {
                  onSelect(chip.key, null);
                }
              }}
            />
          ))}
          {activeFilterCount > 1 && (
            <Button variant="ghost" size="sm" onClick={onClearAll} leftIcon="x">
              {t('filterGroup.clearAll')}
            </Button>
          )}
        </HStack>
      )}
    </div>
  );
};

FilterToolbar.displayName = "FilterToolbar";

/** One select filter as a chip "Label: value ▾" opening its options; a set chip carries a × that removes it. */
const FilterChipSelect: React.FC<{
  filter: FilterDefinition;
  value: string | undefined;
  onSelect: (field: string, value: string | null) => void;
  allLabel?: string;
}> = ({ filter, value, onSelect, allLabel }) => {
  const { t } = useTranslate();
  const [open, setOpen] = useState(false);
  const shown = value === undefined ? (allLabel || t('filterGroup.all')) : (filter.optionLabels?.[value] ?? value);
  const choose = (v: string | null) => {
    onSelect(filter.field, v);
    setOpen(false);
  };
  return (
    <HStack gap="none" align="center" className="shrink-0 rounded-pill border-[length:var(--border-width)] border-border bg-muted" data-filter-field={filter.field}>
      <Popover
        position="bottom"
        showArrow={false}
        open={open}
        onOpenChange={setOpen}
        content={
          <div className="flex flex-col min-w-[min(theme(minWidth.modal-sm),100%)]" role="listbox" aria-label={filter.label}>
            {[null, ...(filter.options ?? [])].map((opt) => {
              const selected = (opt ?? undefined) === value;
              return (
                <button
                  key={opt ?? "all"}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  onClick={() => choose(opt)}
                  className={cn("px-3 py-1.5 text-left text-sm whitespace-nowrap hover:bg-muted", selected && "font-medium")}
                >
                  {opt === null ? (allLabel || t('filterGroup.all')) : (filter.optionLabels?.[opt] ?? opt)}
                </button>
              );
            })}
          </div>
        }
      >
        <button
          type="button"
          aria-haspopup="listbox"
          aria-expanded={open}
          data-testid="filter-chip-trigger"
          className="inline-flex items-center gap-1 whitespace-nowrap px-3 py-1 text-sm"
        >
          <span className="text-muted-foreground">{filter.label}:</span>
          <span className="font-medium">{shown}</span>
          <Icon name="chevron-down" className="h-3.5 w-3.5 text-muted-foreground" />
        </button>
      </Popover>
      {value !== undefined && (
        <button
          type="button"
          onClick={() => onSelect(filter.field, null)}
          aria-label={t('filterGroup.remove', { label: filter.label, value: shown })}
          className="pr-2 pl-0.5 py-1"
        >
          <Icon name="x" className="h-3.5 w-3.5 text-muted-foreground" />
        </button>
      )}
    </HStack>
  );
};

FilterChipSelect.displayName = "FilterChipSelect";

const ActiveFilterChip: React.FC<{ label: string; shown: React.ReactNode; ariaValue: string; onRemove: () => void }> = ({ label, shown, ariaValue, onRemove }) => {
  const { t } = useTranslate();
  return (
    <button
      type="button"
      onClick={onRemove}
      aria-label={t('filterGroup.remove', { label, value: ariaValue })}
      className="inline-flex items-center gap-1 rounded-pill border-[length:var(--border-width)] border-border bg-muted px-3 py-1 text-sm transition-colors duration-fast hover:bg-muted/70"
    >
      <span className="text-muted-foreground">{label}:</span>
      <span className="font-medium">{shown}</span>
      <Icon name="x" className="h-3.5 w-3.5 text-muted-foreground" />
    </button>
  );
};

const RangeText: React.FC<{ from?: string; to?: string }> = ({ from, to }) => {
  const { t } = useTranslate();
  const locale = useFormatLocale();
  const show = (v?: string) => {
    if (v === undefined || v === "") return "…";
    const d = new Date(`${v}T00:00:00`);
    return Number.isNaN(d.getTime()) ? v : d.toLocaleDateString(locale, { day: "numeric", month: "short", year: "numeric" });
  };
  if ((from === undefined || from === "") && (to === undefined || to === "")) return <>{t('filterGroup.anyTime')}</>;
  return <>{`${show(from)} – ${show(to)}`}</>;
};

interface FilterFieldProps {
  filter: FilterDefinition;
  selectedValues: Record<string, string>;
  onSelect: (field: string, value: string | null) => void;
  allLabel?: string;
  /** inline: label beside the control in the bar; stacked: label above it in the panel */
  layout: "inline" | "stacked";
}

/** One filter's label and control; the bar and the panel draw every filter through it. */
const FilterField: React.FC<FilterFieldProps> = ({ filter, selectedValues, onSelect, allLabel, layout }) => {
  const { t } = useTranslate();
  const [rangeOpen, setRangeOpen] = useState(false);
  const kind = resolveFilterType(filter);
  const labelId = `filter-${filter.field}-label`;

  const control = isDateRange(filter) ? (
    <Popover
      position="bottom"
      showArrow={false}
      open={rangeOpen}
      onOpenChange={setRangeOpen}
      content={
        <DateRangePicker
          from={selectedValues[`${filter.field}_from`] ?? ""}
          to={selectedValues[`${filter.field}_to`] ?? ""}
          onChange={({ from, to }) => {
            if (from !== (selectedValues[`${filter.field}_from`] ?? "")) onSelect(`${filter.field}_from`, from || null);
            if (to !== (selectedValues[`${filter.field}_to`] ?? "")) onSelect(`${filter.field}_to`, to || null);
          }}
        />
      }
    >
      <Button variant="secondary" size="sm" leftIcon="calendar" aria-labelledby={labelId} aria-haspopup="dialog" aria-expanded={rangeOpen}>
        <RangeText from={selectedValues[`${filter.field}_from`]} to={selectedValues[`${filter.field}_to`]} />
      </Button>
    </Popover>
  ) : isNumberRange(filter) ? (
    <HStack gap="xs" align="center">
      <RangeSlider
        min={filter.min ?? 0}
        max={filter.max ?? 100}
        step={filter.step ?? 1}
        value={Number(selectedValues[`${filter.field}_min`] ?? filter.min ?? 0)}
        onChange={(v) => onSelect(`${filter.field}_min`, String(v))}
        showTooltip
        aria-label={t('filterGroup.from')}
      />
      <span className="text-muted-foreground">–</span>
      <RangeSlider
        min={filter.min ?? 0}
        max={filter.max ?? 100}
        step={filter.step ?? 1}
        value={Number(selectedValues[`${filter.field}_max`] ?? filter.max ?? 100)}
        onChange={(v) => onSelect(`${filter.field}_max`, String(v))}
        showTooltip
        aria-label={t('filterGroup.to')}
      />
    </HStack>
  ) : kind === "date" ? (
    <Input
      type="date"
      aria-labelledby={labelId}
      value={selectedValues[filter.field] || ""}
      onChange={(e) => onSelect(filter.field, e.target.value || null)}
      clearable
      onClear={() => onSelect(filter.field, null)}
      className="h-button-sm text-sm"
    />
  ) : kind === "text" ? (
    <Input
      aria-labelledby={labelId}
      value={selectedValues[filter.field] || ""}
      onChange={(e) => onSelect(filter.field, e.target.value || null)}
      placeholder={filter.label}
      clearable
      onClear={() => onSelect(filter.field, null)}
      className="h-button-sm text-sm"
    />
  ) : (
    <Select
      aria-label={filter.label}
      value={selectedValues[filter.field] || "all"}
      onValueChange={(v) => onSelect(filter.field, v as string)}
      options={[
        { value: "all", label: allLabel || t('filterGroup.all') },
        ...(filter.options?.map((opt) => ({ value: opt, label: filter.optionLabels?.[opt] ?? opt })) || []),
      ]}
      className="h-button-sm text-sm"
    />
  );

  return layout === "inline" ? (
    <HStack gap="xs" align="center" data-filter-field={filter.field}>
      <span id={labelId} className="text-xs font-medium text-muted-foreground whitespace-nowrap">
        {filter.label}
      </span>
      {control}
    </HStack>
  ) : (
    <div className="flex flex-col gap-1" data-filter-field={filter.field}>
      <span id={labelId} className="text-xs font-medium text-muted-foreground">
        {filter.label}
      </span>
      {control}
    </div>
  );
};

FilterField.displayName = "FilterField";

/** `popover-trigger` puts every filter behind the Filters button, at any width. */
export const FilterGroup: React.FC<FilterGroupProps> = (props) =>
  props.look === "popover-trigger"
    ? <FilterGroupControls {...props} look="toolbar" variant="default" filters={props.filters.map((f) => ({ ...f, primary: false }))} />
    : <FilterGroupControls {...props} />;

FilterGroup.displayName = "FilterGroup";
