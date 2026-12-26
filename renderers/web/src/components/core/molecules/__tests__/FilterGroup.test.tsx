/**
 * FilterGroup Component Tests
 *
 * Tests for filter group functionality including date filter support.
 */
import React, { type ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { FilterGroup, type FilterDefinition } from '../FilterGroup';
import { EventBusProvider } from '../../../../core';

// Wrapper to provide EventBusProvider context
const TestWrapper = ({ children }: { children: ReactNode }) => (
    <EventBusProvider>{children}</EventBusProvider>
);

const renderWithProvider = (ui: React.ReactElement) => {
    return render(ui, { wrapper: TestWrapper });
};

describe('FilterGroup', () => {
    const mockOnFilterChange = vi.fn();
    const mockOnClearAll = vi.fn();

    beforeEach(() => {
        vi.clearAllMocks();
    });

    it.each(['default', 'compact', 'vertical'] as const)('names each option select by its filter label (%s variant)', (variant) => {
        const filters: FilterDefinition[] = [{ primary: true, field: 'category', label: 'Category', options: ['home', 'sports'] }];
        renderWithProvider(
            <FilterGroup entity="Product" filters={filters} variant={variant} onFilterChange={mockOnFilterChange} onClearAll={mockOnClearAll} />
        );
        expect(screen.getByRole('combobox', { name: 'Category' })).toBeInTheDocument();
    });

    it('renders select filters with options', () => {
        const filters: FilterDefinition[] = [
            { primary: true, field: 'status', label: 'Status', options: ['active', 'dormant', 'terminated'] },
        ];

        renderWithProvider(
            <FilterGroup
                entity="Connection"
                filters={filters}
                onFilterChange={mockOnFilterChange}
                onClearAll={mockOnClearAll}
            />
        );

        // Should render the filter label
        expect(screen.getByText('Status')).toBeInTheDocument();

        // Should render a select element
        const select = screen.getByRole('combobox');
        expect(select).toBeInTheDocument();
    });

    it('renders date filter as date input when filterType is "date"', () => {
        const filters: FilterDefinition[] = [
            { primary: true, field: 'assessmentDate', label: 'Assessment Date', filterType: 'date' },
        ];

        renderWithProvider(
            <FilterGroup
                entity="Assessment"
                filters={filters}
                onFilterChange={mockOnFilterChange}
                onClearAll={mockOnClearAll}
            />
        );

        // Should render the filter label
        expect(screen.getByText('Assessment Date')).toBeInTheDocument();

        // Should render a date input
        const dateInput = document.querySelector('input[type="date"]');
        expect(dateInput).toBeInTheDocument();
    });

    it('calls onFilterChange when date filter value changes', () => {
        const filters: FilterDefinition[] = [
            { primary: true, field: 'assessmentDate', label: 'Assessment Date', filterType: 'date' },
        ];

        renderWithProvider(
            <FilterGroup
                entity="Assessment"
                filters={filters}
                onFilterChange={mockOnFilterChange}
                onClearAll={mockOnClearAll}
            />
        );

        const dateInput = document.querySelector('input[type="date"]') as HTMLInputElement;
        fireEvent.change(dateInput, { target: { value: '2025-06-15' } });

        expect(mockOnFilterChange).toHaveBeenCalledWith('assessmentDate', '2025-06-15');
    });

    it('calls onFilterChange with null when date is cleared', () => {
        const filters: FilterDefinition[] = [
            { primary: true, field: 'assessmentDate', label: 'Assessment Date', filterType: 'date' },
        ];

        renderWithProvider(
            <FilterGroup
                entity="Assessment"
                filters={filters}
                onFilterChange={mockOnFilterChange}
                onClearAll={mockOnClearAll}
            />
        );

        const dateInput = document.querySelector('input[type="date"]') as HTMLInputElement;

        // Set a value first
        fireEvent.change(dateInput, { target: { value: '2025-06-15' } });

        // Clear the value
        fireEvent.change(dateInput, { target: { value: '' } });

        expect(mockOnFilterChange).toHaveBeenLastCalledWith('assessmentDate', null);
    });

    it('renders mixed filter types correctly', () => {
        const filters: FilterDefinition[] = [
            { primary: true, field: 'status', label: 'Status', options: ['active', 'dormant'] },
            { primary: true, field: 'assessmentDate', label: 'Assessment Date', filterType: 'date' },
            { primary: true, field: 'category', label: 'Category', options: ['A', 'B', 'C'] },
        ];

        renderWithProvider(
            <FilterGroup
                entity="Assessment"
                filters={filters}
                onFilterChange={mockOnFilterChange}
                onClearAll={mockOnClearAll}
            />
        );

        // Should render all labels
        expect(screen.getByText('Status')).toBeInTheDocument();
        expect(screen.getByText('Assessment Date')).toBeInTheDocument();
        expect(screen.getByText('Category')).toBeInTheDocument();

        // Should render date input
        const dateInput = document.querySelector('input[type="date"]');
        expect(dateInput).toBeInTheDocument();

        // Should render two select elements (status and category)
        const selects = screen.getAllByRole('combobox');
        expect(selects).toHaveLength(2);
    });

    it.each(['daterange', 'date-range'] as const)('draws a %s filter as one range control that opens From and To', (filterType) => {
        const filters: FilterDefinition[] = [
            { primary: true, field: 'createdAt', label: 'Created Date', filterType },
        ];
        renderWithProvider(
            <FilterGroup entity="Assessment" filters={filters} onFilterChange={mockOnFilterChange} onClearAll={mockOnClearAll} />
        );
        expect(screen.getByText('Created Date')).toBeInTheDocument();
        expect(document.querySelectorAll('input[type="date"]')).toHaveLength(0);
        fireEvent.click(screen.getByRole('button', { name: 'Created Date' }));
        expect(document.querySelectorAll('input[type="date"]')).toHaveLength(2);
    });

    it('handles daterange filter changes correctly', () => {
        const filters: FilterDefinition[] = [
            { primary: true, field: 'createdAt', label: 'Created Date', filterType: 'daterange' },
        ];
        renderWithProvider(
            <FilterGroup entity="Assessment" filters={filters} onFilterChange={mockOnFilterChange} onClearAll={mockOnClearAll} />
        );
        fireEvent.click(screen.getByRole('button', { name: 'Created Date' }));
        const [fromInput, toInput] = Array.from(document.querySelectorAll('input[type="date"]')) as HTMLInputElement[];
        fireEvent.change(fromInput, { target: { value: '2025-01-01' } });
        expect(mockOnFilterChange).toHaveBeenCalledWith('createdAt_from', '2025-01-01');
        fireEvent.change(toInput, { target: { value: '2025-12-31' } });
        expect(mockOnFilterChange).toHaveBeenCalledWith('createdAt_to', '2025-12-31');
    });

    it('renders in compact variant with date filters', () => {
        const filters: FilterDefinition[] = [
            { primary: true, field: 'assessmentDate', label: 'Assessment Date', filterType: 'date' },
        ];

        renderWithProvider(
            <FilterGroup
                entity="Assessment"
                filters={filters}
                onFilterChange={mockOnFilterChange}
                onClearAll={mockOnClearAll}
                variant="compact"
            />
        );

        // Should render date input in compact mode
        const dateInput = document.querySelector('input[type="date"]');
        expect(dateInput).toBeInTheDocument();
    });

    it('calls onClearAll when clear all button is clicked', () => {
        const filters: FilterDefinition[] = [
            { primary: true, field: 'status', label: 'Status', options: ['active', 'dormant'] },
            { primary: true, field: 'kind', label: 'Kind', options: ['a', 'b'] },
        ];

        renderWithProvider(
            <FilterGroup
                entity="Connection"
                filters={filters}
                onFilterChange={mockOnFilterChange}
                onClearAll={mockOnClearAll}
            />
        );

        // Two active filters show Clear all beside their pills
        const [status, kind] = screen.getAllByRole('combobox');
        fireEvent.change(status, { target: { value: 'active' } });
        fireEvent.change(kind, { target: { value: 'a' } });

        fireEvent.click(screen.getByText(/Clear all/i));

        expect(mockOnClearAll).toHaveBeenCalled();
    });

    it('shows each active filter as a pill that removes it', () => {
        const filters: FilterDefinition[] = [
            { primary: true, field: 'status', label: 'Status', options: ['active', 'dormant'] },
        ];
        renderWithProvider(
            <FilterGroup entity="Connection" filters={filters} onFilterChange={mockOnFilterChange} />
        );
        fireEvent.change(screen.getByRole('combobox'), { target: { value: 'active' } });
        const pill = screen.getByRole('button', { name: /Remove filter Status: active/i });
        fireEvent.click(pill);
        expect(screen.queryByRole('button', { name: /Remove filter Status/i })).toBeNull();
        expect(mockOnFilterChange).toHaveBeenLastCalledWith('status', null);
    });

    it('control: no active filter shows no pill', () => {
        const filters: FilterDefinition[] = [
            { primary: true, field: 'status', label: 'Status', options: ['active', 'dormant'] },
        ];
        renderWithProvider(
            <FilterGroup entity="Connection" filters={filters} onFilterChange={mockOnFilterChange} />
        );
        expect(screen.queryByTestId('active-filter-pills')).toBeNull();
    });
});

describe('FilterGroup filter type inference', () => {
    it('renders select by default when no filterType specified', () => {
        const filters: FilterDefinition[] = [
            { primary: true, field: 'status', label: 'Status', options: ['active', 'dormant'] },
        ];

        renderWithProvider(
            <FilterGroup
                entity="Connection"
                filters={filters}
                onFilterChange={vi.fn()}
            />
        );

        // Should render a select element
        const select = screen.getByRole('combobox');
        expect(select).toBeInTheDocument();
    });

    it('renders date input when filterType is explicitly "date"', () => {
        const filters: FilterDefinition[] = [
            { primary: true, field: 'someField', label: 'Some Field', filterType: 'date' },
        ];

        renderWithProvider(
            <FilterGroup
                entity="Test"
                filters={filters}
                onFilterChange={vi.fn()}
            />
        );

        // Should render a date input, not a select
        const dateInput = document.querySelector('input[type="date"]');
        const select = screen.queryByRole('combobox');

        expect(dateInput).toBeInTheDocument();
        expect(select).not.toBeInTheDocument();
    });
});

describe('FilterGroup applied values', () => {
    const filters: FilterDefinition[] = [{ primary: true, field: 'status', label: 'Status', options: ['active', 'dormant'] }];
    const bar = (selections?: { field: string; value: string }[]) => (
        <FilterGroup entity="Task" query="TaskQuery" filters={filters} selections={selections} />
    );
    const chosen = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Status' }).value;

    it('does not show an earlier choice of the same query name after a remount', () => {
        const first = renderWithProvider(bar());
        fireEvent.change(screen.getByRole('combobox', { name: 'Status' }), { target: { value: 'active' } });
        first.unmount();
        renderWithProvider(bar());
        expect(chosen()).not.toBe('active');
    });

    it('control: a remounted bar shows the selections the program passes', () => {
        renderWithProvider(bar([{ field: 'status', value: 'active' }]));
        expect(chosen()).toBe('active');
    });
});
