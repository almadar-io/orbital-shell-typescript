'use client';
/**
 * SearchInput Molecule Component
 *
 * A search input component with icon, clear button, and loading state.
 * Uses Input, Icon, Button, and Spinner atoms.
 *
 * Supports Query Singleton pattern via `query` prop for std/Search behavior.
 */

import React, { useState, useCallback, useEffect, useId } from 'react';
import type { A11yProps, EventEmit, ClassString } from '@almadar/core';
import { Search } from 'lucide-react';
import { Input } from '../../../core';
import { Spinner } from '../../../core';
import { Box } from '../../../core';
import { cn } from '../../../core';
import { useEventBus } from '../../../core';
import { useQuerySingleton } from '../../../hooks/useQuerySingleton';
import { useTranslate } from '../../../core';
import { Button } from '../../../core';
import { SuggestionListbox, type InputSuggestion } from '../../../core/lib/suggestionList';
import { HStack } from '../../../core';
import { useMediaQuery, MOBILE_MEDIA_QUERY } from '../../../core';
import { Modal } from './Modal';

/** One suggestion a search box offers while the viewer types. */
export type SearchSuggestion = InputSuggestion;

/**
 * @minWidth 160
 */
export interface SearchInputProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type' | keyof A11yProps>, A11yProps {
  /**
   * Search value (controlled mode)
   */
  value?: string;

  /**
   * Callback when search value changes
   */
  onSearch?: (value: string) => void;

  /**
   * Debounce delay in milliseconds
   * @default 300
   */
  debounceMs?: number;

  /**
   * Show loading state
   * @default false
   */
  isLoading?: boolean;

  /**
   * Placeholder text (the translated "Search" when omitted)
   */
  placeholder?: string;

  /**
   * Show clear button
   * @default true
   */
  clearable?: boolean;

  /**
   * Additional CSS classes
   */
  className?: ClassString;

  /** Declarative search event — emits UI:{event} via eventBus on query submit (alongside canonical UI:SEARCH) */
  event?: EventEmit<{ searchTerm: string; entity?: string }>;

  /**
   * Entity type for context-aware search.
   * When provided, search events include entity context.
   */
  entity?: string;

  /**
   * Query singleton binding for state management.
   * When provided, syncs search state with the query singleton.
   * Example: "@TaskQuery"
   */
  query?: string;

  /**
   * Suggestions to offer while the viewer types; the program narrows them to the text in the box. When given,
   * the box is a combobox: arrows move through the list, Enter or a click picks, Escape closes.
   */
  suggestions?: readonly SearchSuggestion[];

  /** Emitted as UI:{suggestionEvent} with `{ value, label }` when the viewer picks a suggestion. */
  suggestionEvent?: EventEmit<{ value: string; label: string }>;
  /** Emitted as UI:{submitEvent} with `{ searchTerm }` when the viewer presses Enter with text typed and no suggestion highlighted. */
  submitEvent?: EventEmit<{ searchTerm: string }>;

  /**
   * On a phone-width screen, draw a search button that opens the box full screen with its suggestions listed under it.
   * @default false
   */
  expandOnCompact?: boolean;

  /** The place the search looks in first (a client, project or task name); drawn as a chip in the box while non-empty. */
  scopeLabel?: string;
  /** Emitted as UI:{scopeEvent} when the viewer removes the scope chip, so the search looks everywhere. */
  scopeEvent?: EventEmit<Record<string, never>>;
}

export const SearchInput: React.FC<SearchInputProps> = ({
  value,
  onSearch,
  debounceMs = 300,
  isLoading = false,
  placeholder,
  clearable = true,
  className,
  event,
  entity,
  query,
  suggestions,
  suggestionEvent,
  submitEvent,
  expandOnCompact = false,
  scopeLabel,
  scopeEvent,
  ...props
}) => {
  const compact = useMediaQuery(MOBILE_MEDIA_QUERY) && expandOnCompact;
  const [expanded, setExpanded] = useState(false);
  const listId = useId();
  const [listOpen, setListOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const eventBus = useEventBus();
  const { t } = useTranslate();
  const resolvedPlaceholder = placeholder ?? t('common.search');
  const queryState = useQuerySingleton(query);

  // Initialize from query singleton or controlled value
  const initialValue = queryState?.search ?? value ?? '';
  const [searchValue, setSearchValue] = useState(initialValue);
  const [debounceTimer, setDebounceTimer] = useState<NodeJS.Timeout | null>(null);

  // Sync with query singleton changes
  useEffect(() => {
    if (queryState && queryState.search !== searchValue) {
      setSearchValue(queryState.search);
    }
  }, [queryState?.search]);

  const submit = useCallback((term: string) => {
    if (queryState) {
      queryState.setSearch(term);
    }
    onSearch?.(term);
    // A knob left at the canonical default emits once via the generic UI:SEARCH below, not twice.
    if (event && event !== 'SEARCH') {
      eventBus.emit(`UI:${event}`, { searchTerm: term, ...(entity !== undefined ? { entity } : {}) });
    }
    // The generic UI:SEARCH for entity lists, tables and grids when entity, event or query is configured.
    if (event || entity || query) {
      eventBus.emit('UI:SEARCH', { searchTerm: term, ...(entity !== undefined ? { entity } : {}), ...(query !== undefined ? { query } : {}) });
    }
  }, [onSearch, event, entity, query, eventBus, queryState]);

  const handleChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const newValue = e.target.value;
    setSearchValue(newValue);

    if (debounceTimer) {
      clearTimeout(debounceTimer);
    }

    setListOpen(true);
    setActive(-1);
    const timer = setTimeout(() => submit(newValue), debounceMs);

    setDebounceTimer(timer);
  }, [submit, debounceMs, debounceTimer]);

  const handleClear = useCallback(() => {
    setSearchValue('');

    // Update query singleton if connected
    if (queryState) {
      queryState.setSearch('');
    }

    if (debounceTimer) {
      clearTimeout(debounceTimer);
    }
    setListOpen(false);
    setActive(-1);
    // A cleared box searches for nothing, so a list the search narrowed shows everything again.
    submit('');

    if (event || query) {
      eventBus.emit('UI:CLEAR_SEARCH', { searchTerm: '', ...(entity !== undefined ? { entity } : {}), ...(query !== undefined ? { query } : {}) });
    }
  }, [submit, debounceTimer, event, query, entity, eventBus]);

  const shown = suggestions ?? [];
  const listVisible = listOpen && shown.length > 0 && searchValue.trim() !== '';

  const pick = useCallback((suggestion: SearchSuggestion) => {
    setListOpen(false);
    setActive(-1);
    setExpanded(false);
    if (suggestionEvent) {
      eventBus.emit(`UI:${suggestionEvent}`, { value: suggestion.value, label: suggestion.label });
    }
  }, [suggestionEvent, eventBus]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>) => {
    if (listVisible && e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => (i + 1) % shown.length);
    } else if (listVisible && e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (i <= 0 ? shown.length - 1 : i - 1));
    } else if (e.key === 'Escape') {
      setListOpen(false);
      setActive(-1);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (listVisible && active >= 0 && shown[active]) {
        pick(shown[active]);
        return;
      }
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
      setListOpen(false);
      submit(searchValue);
      if (submitEvent && searchValue.trim() !== '') {
        eventBus.emit(`UI:${submitEvent}`, { searchTerm: searchValue.trim() });
      }
    }
  }, [listVisible, shown, active, pick, debounceTimer, submit, searchValue, submitEvent, eventBus]);

  // Sync with controlled value prop
  useEffect(() => {
    if (value !== undefined && value !== searchValue && !query) {
      setSearchValue(value);
    }
  }, [value, query]);

  useEffect(() => {
    return () => {
      if (debounceTimer) {
        clearTimeout(debounceTimer);
      }
    };
  }, [debounceTimer]);

  const renderBox = (fullScreen: boolean) => (
    <Box className={cn('relative', fullScreen ? 'w-full' : className)}>
      {scopeLabel ? (
        <Box className="absolute inset-y-0 right-10 z-10 flex items-center">
          <Button
            variant="secondary"
            size="sm"
            data-search-scope
            aria-label={t('aria.removeSearchScope', { label: scopeLabel })}
            onClick={() => { if (scopeEvent) eventBus.emit(`UI:${scopeEvent}`, {}); }}
            className="h-7 max-w-[12rem] truncate px-2 text-xs"
          >
            {scopeLabel} ×
          </Button>
        </Box>
      ) : null}
      <Input
        type="search"
        value={searchValue}
        onChange={handleChange}
        placeholder={resolvedPlaceholder}
        icon={Search}
        clearable={clearable && !isLoading}
        onClear={handleClear}
        aria-busy={isLoading || undefined}
        className={cn(scopeLabel ? "pr-52" : "pr-10", "[&::-webkit-search-cancel-button]:appearance-none")}
        {...props}
        {...(fullScreen ? { autoFocus: true } : {})}
        {...(suggestions !== undefined
          ? {
              role: 'combobox',
              'aria-autocomplete': 'list' as const,
              'aria-expanded': listVisible,
              'aria-controls': listId,
              ...(listVisible && active >= 0 ? { 'aria-activedescendant': `${listId}-${active}` } : {}),
            }
          : {})}
        onKeyDown={(e: React.KeyboardEvent<HTMLInputElement>) => {
          handleKeyDown(e);
          props.onKeyDown?.(e);
        }}
        onFocus={(e: React.FocusEvent<HTMLInputElement>) => {
          setListOpen(true);
          props.onFocus?.(e);
        }}
        onBlur={(e: React.FocusEvent<HTMLInputElement>) => {
          setListOpen(false);
          props.onBlur?.(e);
        }}
      />
      {listVisible && (
        <SuggestionListbox id={listId} suggestions={shown} active={active} placement={fullScreen ? 'inline' : 'bottom'} onPick={pick} onHover={setActive} />
      )}
      {isLoading && (
        <Box className="absolute right-3 top-1/2 -translate-y-1/2">
          <Spinner size="sm" color="primary" />
        </Box>
      )}
    </Box>
  );

  if (!compact) return renderBox(false);

  return (
    <>
      <Button
        variant="ghost"
        icon={Search}
        aria-label={resolvedPlaceholder}
        title={searchValue || resolvedPlaceholder}
        onClick={() => { setExpanded(true); setListOpen(true); }}
        className={cn('shrink-0 min-h-[44px] min-w-[44px]', className)}
      />
      <Modal isOpen={expanded} onClose={() => setExpanded(false)} showCloseButton={false} size="full" look="full-screen">
        <HStack align="start" gap="sm">
          <Box className="min-w-0 flex-1">{renderBox(true)}</Box>
          <Button variant="ghost" onClick={() => setExpanded(false)}>{t('common.cancel')}</Button>
        </HStack>
      </Modal>
    </>
  );
};

SearchInput.displayName = 'SearchInput';

