'use client';
/**
 * Chart Organism Component
 *
 * Data visualization. Supports bar / line / pie / area / donut / scatter /
 * histogram chart types. Renders multi-series natively for bar / line / area
 * via the `series` prop. Pie / donut consume the first series only. Scatter
 * plots raw {x,y} points; histogram renders pre-binned data as gap-less bars.
 *
 * Bus integration:
 *  - top-level `actions[].event` → `UI:{event}` on click (existing behavior)
 *  - per-data-point `drillEvent` → `UI:{drillEvent}` with `{ label, value, seriesLabel? }`
 *
 * Time axis: when `timeAxis: true`, ISO date labels are formatted via Intl
 * (e.g. "Mar 2026"). Positioning remains evenly spaced (real time-scale
 * alignment is deliberately deferred).
 */

import { useItemMoves } from "../../../lib/item-move";
import { useContainerWidth } from "../../../hooks/useContainerWidth";
import React, { useMemo, useCallback, useRef } from "react";
import { cn } from '../../../core';
import { pressableProps } from '../../../core';
import type { A11yProps, SkeletonSpec, ClassString } from "@almadar/core";
import { Skeleton, shapeOfSpec } from "./Skeleton";
import { domPassthrough } from '../../../core';
import { formatValue } from '../../../core';
import { Typography, Badge, Box } from '../../../core';
import { useContentSurface } from '../../../core';
import type { SurfaceMode } from '@almadar/core';
import { VStack, HStack } from '../../../core';
import { LoadingState } from "./LoadingState";
import { ErrorState } from "./ErrorState";
import { EmptyState, type EmptyStateSlotProps } from "./EmptyState";
import { useEventBus, useNavStack } from '../../../core';
import { useTranslate, useFormatLocale, type TranslateFunction } from '../../../core';
import type { UiError } from '../../../core';
import type { EventKey } from "@almadar/core";

export type ChartType =
    | "bar"
    | "line"
    | "pie"
    | "area"
    | "donut"
    | "scatter"
    | "histogram";

/**
 * Layer 2 visual treatment for the chart pattern — drives the chart
 * sub-renderer (bar / line / pie / etc.). The chart "look" axis is the chart
 * KIND, not pure visual styling. `look` is the primary surface; the legacy
 * `chartType` prop remains as an alias.
 *
 * Mapping to `chartType`:
 *  - `bar-vertical`   ↔ `bar`        (default)
 *  - `bar-horizontal` ↔ (new)        renders bars laid out horizontally
 *  - `line`           ↔ `line`
 *  - `area`           ↔ `area`
 *  - `pie`            ↔ `pie`
 *  - `donut`          ↔ `donut`
 *  - `scatter`        ↔ `scatter`
 *  - `histogram`      ↔ `histogram`
 */
export type ChartLook =
    | "bar-vertical"
    | "bar-horizontal"
    | "line"
    | "area"
    | "pie"
    | "donut"
    | "scatter"
    | "histogram";

export type ChartStackMode = "none" | "stack" | "normalize";

export interface ChartSeriesPoint {
    label: string;
    value: number;
    color?: string;
    /** On a line chart the segment that ends at this point is drawn dashed (a month-to-date value continuing the solid line). */
    dashed?: boolean;
}

export interface ChartScatterPoint {
    x: number;
    y: number;
    label?: string;
    size?: number;
    color?: string;
}

export interface ChartSeries {
    name: string;
    data: readonly ChartSeriesPoint[];
    color?: string;
    dashed?: boolean;
}

/** A horizontal target line across a bar chart, at `value` on the value scale, named by `label`. */
export interface ChartReferenceLine {
    value: number;
    label: string;
}

export interface ChartAction {
    label: string;
    event?: EventKey;
    navigatesTo?: string;
    variant?: "primary" | "secondary" | "ghost";
}

export interface ChartProps extends Omit<React.AriaAttributes, keyof A11yProps>, A11yProps, EmptyStateSlotProps {
    /** Content surface: `auto` paints the theme's surface behind this block unless it already sits on one (a card, dialog or another block); `none` opts out. */
    surface?: SurfaceMode;
    /** Chart title */
    title?: string;
    /** Chart subtitle / description */
    subtitle?: string;
    /**
     * Chart type (legacy alias for `look`).
     * @synonyms chart style, graph type, bar chart, line chart, pie chart, area chart, donut chart, scatter plot, histogram
     * @tier domain
     */
    chartType?: ChartType;
    /**
     * Layer 2 visual treatment — drives the chart sub-renderer (bar / line / pie / etc.).
     * @synonyms chart style, render style, visual treatment
     * @tier presentation
     */
    look?: ChartLook;
    /** Multi-series data */
    series?: readonly ChartSeries[];
    /** Simple single-series shorthand (bar/line/pie/area/donut/histogram) */
    data?: readonly ChartSeriesPoint[];
    /** Raw {x,y} points for scatter */
    scatterData?: readonly ChartScatterPoint[];
    /** Chart height in px */
    height?: number;
    /** Title under the horizontal axis of a bar, line, area, scatter or histogram chart; never drawn on a pie or donut. */
    xAxisLabel?: string;
    /** Title beside the vertical axis of a bar, line, area, scatter or histogram chart, rotated; never drawn on a pie or donut. */
    yAxisLabel?: string;
    /** Show legend */
    showLegend?: boolean;
    /** Show values on chart */
    showValues?: boolean;
    /** A target line drawn across bar charts at `value`, captioned with `label` (ignored by a normalised stack). */
    referenceLine?: ChartReferenceLine;
    /** Stack mode for bar / area */
    stack?: ChartStackMode;
    /** Format X-axis labels as time (ISO date in → "Mar 2026"-style label out) */
    timeAxis?: boolean;
    /** Bucket granularity of a time axis — labels read "Oct 2", "Week of Sep 28", "Oct 2026", "Q4 2026" or "2026" */
    period?: ChartTimePeriod;
    /** Event name emitted as `UI:{drillEvent}` with `{ label, value, seriesLabel? }` on data-point click */
    drillEvent?: string;
    /** Top-level chart actions (export, refresh, etc.) */
    actions?: readonly ChartAction[];
    /** Loading state */
    isLoading?: boolean;
    /** Skeleton drawn while loading, and the shape an empty slot shows while this element's server render is in flight (`none` opts out). */
    skeleton?: SkeletonSpec;
    /** Error state */
    error?: UiError | null;
    /** Additional CSS classes */
    className?: ClassString;
}

function pointName(label: string, seriesName: string, value: number): string {
    return seriesName === "default" ? `${label}: ${value}` : `${label}, ${seriesName}: ${value}`;
}

const FOCUS_SVG = "focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2";

const CHART_COLORS = [
    "var(--color-primary)",
    "var(--color-success)",
    "var(--color-warning)",
    "var(--color-error)",
    "var(--color-info)",
    "var(--color-accent)",
];

const seriesColor = (series: ChartSeries, idx: number): string =>
    series.color ?? CHART_COLORS[idx % CHART_COLORS.length];

// Bar length already encodes the category; hue encodes only series identity, so
// one series is one colour (a rainbow implies a legend that isn't there).
// A colour the program states on a point wins.
const barColor = (series: ChartSeries, sIdx: number, label: string): string =>
    series.data.find((d) => d.label === label)?.color ?? seriesColor(series, sIdx);

/** Up to this many categories wrap their labels; more are thinned to every n-th, whole. */
const WRAPPED_LABELS = 8;

const LABEL_ALIGN = { start: "self-start", middle: "text-center", end: "self-end" } as const;

/** How a label centred on `x` is anchored so that it stays inside `width`. */
function labelAnchor(label: string, x: number, width: number | null, charWidth: number): "start" | "middle" | "end" {
    if (width === null) return "middle";
    const half = (label.length * charWidth) / 2;
    if (x + half > width) return "end";
    return x - half < 0 ? "start" : "middle";
}

/** Every n-th label is drawn so the longest one fits its share of `width`; 1 draws them all. */
const labelStep = (labels: readonly string[], width: number | null, charWidth: number): number => {
    if (!width || labels.length === 0) return 1;
    const longest = Math.max(...labels.map((l) => l.length)) * charWidth + 8;
    return Math.max(1, Math.ceil((longest * labels.length) / width));
};

/** Granularity of a time-axis bucket — the `period` a bucketing atom grouped by. */
export type ChartTimePeriod = "day" | "week" | "month" | "quarter" | "year";

// Buckets start at 00:00 UTC, so labels read in UTC: a local-time reading
// west of UTC would name the previous day or month.
const dayFormatter = (locale: string) => new Intl.DateTimeFormat(locale, { month: "short", day: "numeric", timeZone: "UTC" });
const monthFormatter = (locale: string) => new Intl.DateTimeFormat(locale, { month: "short", year: "numeric", timeZone: "UTC" });

/** A time-axis label at the granularity of its bucket (an ISO date, or an epoch-ms key when `period` is set); a non-date label passes through. */
export const formatTimeLabel = (
    raw: string,
    period: ChartTimePeriod | undefined,
    i18n: { t: TranslateFunction; locale: string },
): string => {
    const { t, locale } = i18n;
    // A bucketing atom (it declares `period`) keys buckets by their epoch-ms start.
    const parsed = new Date(period !== undefined && /^-?\d+$/.test(raw) ? Number(raw) : raw);
    if (Number.isNaN(parsed.getTime())) return raw;
    switch (period) {
        case "day":
            return dayFormatter(locale).format(parsed);
        case "week":
            return t("chart.weekOf", { date: dayFormatter(locale).format(parsed) });
        case "quarter":
            return t("chart.quarterOf", {
                quarter: new Intl.NumberFormat(locale).format(Math.floor(parsed.getUTCMonth() / 3) + 1),
                year: new Intl.NumberFormat(locale, { useGrouping: false }).format(parsed.getUTCFullYear()),
            });
        case "year":
            return new Intl.NumberFormat(locale, { useGrouping: false }).format(parsed.getUTCFullYear());
        default:
            return monthFormatter(locale).format(parsed);
    }
};

/** The target line inside one bar column (vertical bars) or row (horizontal bars); the caption shows once. */
const ReferenceMark: React.FC<{
    reference: ChartReferenceLine;
    maxValue: number;
    minValue?: number;
    horizontal: boolean;
    showLabel: boolean;
}> = ({ reference, maxValue, minValue = 0, horizontal, showLabel }) => {
    const pct = Math.min(100, Math.max(0, ((reference.value - minValue) / (maxValue - minValue)) * 100));
    const text = `${reference.label}: ${reference.value}`;
    return (
        <Box
            data-chart-reference-line=""
            title={text}
            className="absolute pointer-events-none"
            style={
                horizontal
                    ? { left: `${pct}%`, top: 0, bottom: 0, borderLeft: "2px dashed var(--color-foreground)" }
                    : { bottom: `${pct}%`, left: 0, right: 0, borderTop: "2px dashed var(--color-foreground)" }
            }
        >
            {showLabel && (
                <Typography
                    variant="caption"
                    color="secondary"
                    className="absolute whitespace-nowrap bg-card/80 px-1 rounded-sm"
                    style={horizontal ? { left: 4, top: 0 } : { right: 0, bottom: 2 }}
                >
                    {text}
                </Typography>
            )}
        </Box>
    );
};

/** Bar chart renderer — multi-series + stack modes */
const BarChart: React.FC<{
    series: readonly ChartSeries[];
    height: number;
    showValues: boolean;
    stack: ChartStackMode;
    timeAxis: boolean;
    period?: ChartTimePeriod;
    histogram?: boolean;
    horizontal?: boolean;
    referenceLine?: ChartReferenceLine;
    onPointClick?: (point: ChartSeriesPoint, seriesName: string) => void;
}> = ({ series, height, showValues, stack, timeAxis, period, histogram = false, horizontal = false, referenceLine, onPointClick }) => {
    const i18n = useTranslate();
    const formatLocale = useFormatLocale();
    const categories = useMemo(() => {
        const set: string[] = [];
        const seen = new Set<string>();
        for (const s of series) {
            for (const p of s.data) {
                if (!seen.has(p.label)) {
                    seen.add(p.label);
                    set.push(p.label);
                }
            }
        }
        return set;
    }, [series]);

    const valueAt = useCallback(
        (s: ChartSeries, label: string): number => {
            const p = s.data.find((d) => d.label === label);
            return p ? p.value : 0;
        },
        [],
    );

    const columnTotals = useMemo(() => {
        if (stack === "none") return null;
        return categories.map((label) =>
            series.reduce((sum, s) => sum + valueAt(s, label), 0),
        );
    }, [categories, series, stack, valueAt]);

    const maxValue = useMemo(() => {
        if (stack === "normalize") return 100;
        let m = referenceLine ? Math.max(1, referenceLine.value) : 1;
        if (stack === "stack" && columnTotals) {
            return Math.max(...columnTotals, m);
        }
        for (const s of series) {
            for (const p of s.data) if (p.value > m) m = p.value;
        }
        return m;
    }, [series, stack, columnTotals, referenceLine]);
    const reference = stack === "normalize" ? undefined : referenceLine;
    // Side-by-side vertical bars hang below a zero line; stacked and horizontal bars start at zero.
    const minValue = useMemo(
        () => (stack === "none" && !horizontal ? Math.min(0, ...series.flatMap((s) => s.data.map((p) => p.value))) : 0),
        [series, stack, horizontal],
    );
    const span = maxValue - minValue;
    const zeroAt = (-minValue / span) * 100;

    // A category that joins or leaves slides the others along with a glide.
    const moves = useItemMoves(true);
    const plotRef = useRef<HTMLDivElement>(null);
    const plotWidth = useContainerWidth(plotRef);
    const shownLabels = useMemo(
        () => categories.map((label) => (timeAxis ? formatTimeLabel(label, period, { t: i18n.t, locale: formatLocale }) : label)),
        [categories, timeAxis, period, i18n.t, formatLocale],
    );
    const wrapped = categories.length <= WRAPPED_LABELS;
    const step = wrapped ? 1 : labelStep(shownLabels, plotWidth, 7);
    const axisLabel = (catIdx: number) => (
        <Typography
            variant="caption"
            color="secondary"
            className={wrapped ? "w-full text-center line-clamp-2 break-words" : cn("whitespace-nowrap", LABEL_ALIGN[labelAnchor(shownLabels[catIdx], ((catIdx + 0.5) * (plotWidth ?? 0)) / categories.length, plotWidth, 7)])}
            {...(catIdx % step !== 0 && { "aria-hidden": true })}
        >
            {catIdx % step === 0 ? shownLabels[catIdx] : "\u00a0"}
        </Typography>
    );

    if (horizontal) {
        const valueWidth = `max(${Math.max(...categories.map((label) => String(valueAt(series[0], label)).length), 1)}ch, 40px)`;
        const nameWidth = `min(${Math.max(...shownLabels.map((l) => l.length), 1)}ch, 45%)`;
        return (
            <VStack gap="xs" align="stretch" className="w-full" style={{ minHeight: height }} data-item-move-root={moves.root}>
                {categories.map((label, catIdx) => {
                    const total = columnTotals?.[catIdx] ?? 1;
                    return (
                        <HStack key={label} gap="sm" align="center" className="w-full" data-item-key={label} data-item-move={moves.row}>
                            <Typography
                                variant="caption"
                                color="secondary"
                                className="text-right line-clamp-2 break-words"
                                style={{ width: nameWidth, flexShrink: 0 }}
                            >
                                {shownLabels[catIdx]}
                            </Typography>
                            <HStack
                                gap={stack === "none" ? "xs" : "none"}
                                align="center"
                                className="flex-1 min-w-0 relative"
                                style={{ height: 24 }}
                            >
                                {reference && <ReferenceMark reference={reference} maxValue={maxValue} horizontal showLabel={catIdx === 0} />}
                                {series.map((s, sIdx) => {
                                    const value = valueAt(s, label);
                                    const ratio =
                                        stack === "normalize"
                                            ? total === 0
                                                ? 0
                                                : (value / total) * 100
                                            : (value / maxValue) * 100;
                                    const color = barColor(s, sIdx, label);
                                    return (
                                        <Box
                                            key={s.name}
                                            className="h-full rounded-r-sm transition-all duration-slow ease-standard min-w-[2px] cursor-pointer hover:opacity-80"
                                            style={{
                                                width: `${ratio}%`,
                                                backgroundColor: color,
                                            }}
                                            {...pressableProps(
                                                onPointClick
                                                    ? () => onPointClick({ label, value, color }, s.name)
                                                    : undefined,
                                            )}
                                            {...(onPointClick ? { "aria-label": pointName(label, s.name, value) } : undefined)}
                                            title={pointName(label, s.name, value)}
                                        />
                                    );
                                })}
                            </HStack>
                            {showValues && series.length === 1 && (
                                <Typography
                                    variant="caption"
                                    color="secondary"
                                    className="tabular-nums whitespace-nowrap"
                                    style={{ width: valueWidth, flexShrink: 0 }}
                                >
                                    {valueAt(series[0], label)}
                                </Typography>
                            )}
                        </HStack>
                    );
                })}
            </VStack>
        );
    }

    return (
        <div ref={plotRef} className="w-full">
        <HStack
            gap={histogram ? "none" : "xs"}
            align="end"
            className="w-full"
            style={{ height }}
            data-item-move-root={moves.root}
        >
            {categories.map((label, catIdx) => {
                if (stack === "none") {
                    return (
                        <VStack
                            key={label}
                            gap="xs"
                            align="center"
                            flex
                            className="min-w-0"
                            style={{ height: "100%" }}
                            data-item-key={label}
                            data-item-move={moves.row}
                        >
                            <HStack gap={histogram ? "none" : "xs"} align="end" justify={histogram ? undefined : "center"} className="w-full flex-1 min-h-0 relative">
                                {reference && <ReferenceMark reference={reference} maxValue={maxValue} minValue={minValue} horizontal={false} showLabel={catIdx === categories.length - 1} />}
                                {minValue < 0 && (
                                    <Box
                                        data-chart-zero-line=""
                                        className="absolute left-0 right-0 pointer-events-none"
                                        style={{ bottom: `${zeroAt}%`, borderTop: "1px solid var(--color-border)" }}
                                    />
                                )}
                                {series.map((s, sIdx) => {
                                    const value = valueAt(s, label);
                                    const barHeight = (Math.abs(value) / span) * 100;
                                    const color = barColor(s, sIdx, label);
                                    return (
                                        <Box
                                            key={s.name}
                                            className={cn(
                                                "transition-all duration-slow ease-standard min-h-[4px] cursor-pointer hover:opacity-80",
                                                value < 0 ? "rounded-b-sm" : "rounded-t-sm",
                                                histogram ? "flex-1 mx-0" : "flex-1",
                                            )}
                                            style={{
                                                height: `${barHeight}%`,
                                                ...(minValue < 0 && { position: "relative", bottom: `${((Math.min(value, 0) - minValue) / span) * 100}%` }),
                                                // Cap width so a lone category doesn't paint the whole plot as one solid block; narrow columns are unaffected (flex-1 binds first).
                                                ...(!histogram && { maxWidth: 72 }),
                                                backgroundColor: color,
                                            }}
                                            {...pressableProps(
                                                onPointClick
                                                    ? () => onPointClick({ label, value, color }, s.name)
                                                    : undefined,
                                            )}
                                            {...(onPointClick ? { "aria-label": pointName(label, s.name, value) } : undefined)}
                                            title={pointName(label, s.name, value)}
                                        />
                                    );
                                })}
                            </HStack>
                            {showValues && series.length === 1 && (
                                <Typography variant="caption" color="secondary" className="tabular-nums">
                                    {valueAt(series[0], label)}
                                </Typography>
                            )}
                            {axisLabel(catIdx)}
                        </VStack>
                    );
                }

                const total = columnTotals?.[catIdx] ?? 1;
                return (
                    <VStack
                        key={label}
                        gap="xs"
                        align="center"
                        flex
                        className="min-w-0"
                        style={{ height: "100%" }}
                        data-item-key={label}
                        data-item-move={moves.row}
                    >
                        <VStack gap="none" className="w-full flex-1 min-h-0 relative" justify="end">
                            {reference && <ReferenceMark reference={reference} maxValue={maxValue} horizontal={false} showLabel={catIdx === categories.length - 1} />}
                            {series.map((s, sIdx) => {
                                const value = valueAt(s, label);
                                const ratio =
                                    stack === "normalize"
                                        ? total === 0
                                            ? 0
                                            : (value / total) * 100
                                        : (value / maxValue) * 100;
                                const color = barColor(s, sIdx, label);
                                return (
                                    <Box
                                        key={s.name}
                                        className="w-full transition-all duration-slow ease-standard cursor-pointer hover:opacity-80"
                                        style={{
                                            height: `${ratio}%`,
                                            backgroundColor: color,
                                        }}
                                        {...pressableProps(
                                            onPointClick
                                                ? () => onPointClick({ label, value, color }, s.name)
                                                : undefined,
                                        )}
                                        {...(onPointClick ? { "aria-label": pointName(label, s.name, value) } : undefined)}
                                        title={pointName(label, s.name, value)}
                                    />
                                );
                            })}
                        </VStack>
                        {axisLabel(catIdx)}
                    </VStack>
                );
            })}
        </HStack>
        </div>
    );
};

/** Pie / Donut renderer (single-series). */
const PieChart: React.FC<{
    data: readonly ChartSeriesPoint[];
    height: number;
    showValues: boolean;
    donut?: boolean;
    onPointClick?: (point: ChartSeriesPoint, seriesName: string) => void;
}> = ({ data, height, showValues, donut = false, onPointClick }) => {
    const formatLocale = useFormatLocale();
    const total = data.reduce((sum, d) => sum + d.value, 0);
    const size = Math.min(height, 200);
    const radius = size / 2 - 8;
    const innerRadius = donut ? radius * 0.6 : 0;
    const center = size / 2;

    const segments = useMemo(() => {
        if (!Number.isFinite(total) || total <= 0) return [];
        let currentAngle = -Math.PI / 2;
        return data.map((point, idx) => {
            const angle = (point.value / total) * 2 * Math.PI;
            const startAngle = currentAngle;
            const endAngle = currentAngle + angle;
            currentAngle = endAngle;

            const largeArc = angle > Math.PI ? 1 : 0;
            const x1 = center + radius * Math.cos(startAngle);
            const y1 = center + radius * Math.sin(startAngle);
            const x2 = center + radius * Math.cos(endAngle);
            const y2 = center + radius * Math.sin(endAngle);

            // A 100% slice spans the full circle, so its arc endpoints
            // coincide and SVG drops the segment — split it into two half
            // arcs (each exactly π, so either largeArc value draws them).
            const fullCircle = angle >= 2 * Math.PI - 1e-9;
            const midAngle = startAngle + angle / 2;
            const xm = center + radius * Math.cos(midAngle);
            const ym = center + radius * Math.sin(midAngle);

            let d: string;
            if (innerRadius > 0) {
                const ix1 = center + innerRadius * Math.cos(startAngle);
                const iy1 = center + innerRadius * Math.sin(startAngle);
                const ix2 = center + innerRadius * Math.cos(endAngle);
                const iy2 = center + innerRadius * Math.sin(endAngle);
                if (fullCircle) {
                    const ixm = center + innerRadius * Math.cos(midAngle);
                    const iym = center + innerRadius * Math.sin(midAngle);
                    d = `M ${ix1} ${iy1} L ${x1} ${y1} A ${radius} ${radius} 0 1 1 ${xm} ${ym} A ${radius} ${radius} 0 1 1 ${x2} ${y2} L ${ix2} ${iy2} A ${innerRadius} ${innerRadius} 0 1 0 ${ixm} ${iym} A ${innerRadius} ${innerRadius} 0 1 0 ${ix1} ${iy1} Z`;
                } else {
                    d = `M ${ix1} ${iy1} L ${x1} ${y1} A ${radius} ${radius} 0 ${largeArc} 1 ${x2} ${y2} L ${ix2} ${iy2} A ${innerRadius} ${innerRadius} 0 ${largeArc} 0 ${ix1} ${iy1} Z`;
                }
            } else if (fullCircle) {
                d = `M ${center} ${center} L ${x1} ${y1} A ${radius} ${radius} 0 1 1 ${xm} ${ym} A ${radius} ${radius} 0 1 1 ${x2} ${y2} Z`;
            } else {
                d = `M ${center} ${center} L ${x1} ${y1} A ${radius} ${radius} 0 ${largeArc} 1 ${x2} ${y2} Z`;
            }

            return {
                d,
                color: point.color || CHART_COLORS[idx % CHART_COLORS.length],
                label: point.label,
                value: point.value,
                percentage: ((point.value / total) * 100).toFixed(1),
            };
        });
    }, [data, total, radius, innerRadius, center]);

    return (
        <HStack gap="md" align="center" justify="center" className="w-full">
            <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`}>
                {segments.map((seg, idx) => (
                    <path
                        key={idx}
                        d={seg.d}
                        fill={seg.color}
                        stroke="var(--color-card)"
                        strokeWidth="2"
                        className={cn("transition-opacity duration-fast hover:opacity-80 cursor-pointer", FOCUS_SVG)}
                        {...pressableProps<SVGPathElement>(
                            onPointClick
                                ? () => onPointClick({ label: seg.label, value: seg.value, color: seg.color }, "default")
                                : undefined,
                        )}
                        {...(onPointClick ? { "aria-label": pointName(seg.label, "default", seg.value) } : undefined)}
                    />
                ))}
                {donut && (
                    <text
                        x={center}
                        y={center}
                        textAnchor="middle"
                        dominantBaseline="middle"
                        fill="var(--color-foreground)"
                        fontSize="14"
                        fontWeight="bold"
                    >
                        {total}
                    </text>
                )}
            </svg>
            {showValues && (
                <VStack gap="xs">
                    {segments.map((seg, idx) => (
                        <HStack key={idx} gap="xs" align="center">
                            <Box
                                className="w-3 h-3 rounded-sm flex-shrink-0"
                                style={{ backgroundColor: seg.color }}
                            />
                            <Typography variant="caption" color="secondary" className="truncate">
                                {seg.label}: {new Intl.NumberFormat(formatLocale, { style: "percent", minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(Number(seg.percentage) / 100)}
                            </Typography>
                        </HStack>
                    ))}
                </VStack>
            )}
        </HStack>
    );
};

/** Line / Area renderer — multi-series. Time-axis is positional. */
const LineChart: React.FC<{
    series: readonly ChartSeries[];
    height: number;
    showValues: boolean;
    fill?: boolean;
    timeAxis: boolean;
    period?: ChartTimePeriod;
    onPointClick?: (point: ChartSeriesPoint, seriesName: string) => void;
}> = ({ series, height, showValues, fill = false, timeAxis, period, onPointClick }) => {
    const i18n = useTranslate();
    const formatLocale = useFormatLocale();
    const plotRef = useRef<HTMLDivElement>(null);
    const plotWidth = useContainerWidth(plotRef);
    const width = plotWidth || 400;
    const padding = { top: 20, right: 20, bottom: 30, left: 40 };
    const chartWidth = width - padding.left - padding.right;
    const chartHeight = height - padding.top - padding.bottom;

    const labels = useMemo(() => {
        const seen = new Set<string>();
        const out: string[] = [];
        for (const s of series) {
            for (const p of s.data) {
                if (!seen.has(p.label)) {
                    seen.add(p.label);
                    out.push(p.label);
                }
            }
        }
        return out;
    }, [series]);

    const maxValue = useMemo(() => {
        let m = 1;
        for (const s of series) {
            for (const p of s.data) if (p.value > m) m = p.value;
        }
        return m;
    }, [series]);

    // A lone category has no line to draw: it sits mid-plot and carries its value.
    const xFor = useCallback(
        (idx: number) =>
            labels.length === 1
                ? padding.left + chartWidth / 2
                : padding.left + (idx / (labels.length - 1)) * chartWidth,
        [labels.length, chartWidth, padding.left],
    );
    const valueTicks = useMemo(() => {
        const ticks: number[] = [];
        for (const frac of [0, 0.5, 1]) {
            const v = Math.round(maxValue * frac);
            if (ticks[ticks.length - 1] !== v) ticks.push(v);
        }
        return ticks;
    }, [maxValue]);

    const yFor = useCallback(
        (value: number) =>
            padding.top + chartHeight - (value / maxValue) * chartHeight,
        [maxValue, chartHeight, padding.top],
    );

    const shownLabels = labels.map((label) => (timeAxis ? formatTimeLabel(label, period, { t: i18n.t, locale: formatLocale }) : label));
    const step = labelStep(shownLabels, plotWidth ? chartWidth : null, 6);

    return (
        <div ref={plotRef} className="w-full">
        <svg
            width="100%"
            height={height}
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="xMidYMid meet"
        >
            {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                const y = padding.top + chartHeight * (1 - frac);
                return (
                    <line
                        key={frac}
                        x1={padding.left}
                        y1={y}
                        x2={width - padding.right}
                        y2={y}
                        stroke="var(--color-border)"
                        strokeDasharray="4 4"
                        opacity={0.5}
                    />
                );
            })}
            {series.map((s, sIdx) => {
                const color = seriesColor(s, sIdx);
                const points = labels.flatMap((label, idx) => {
                    const point = s.data.find((d) => d.label === label);
                    if (!point) return [];
                    return [{
                        x: xFor(idx),
                        y: yFor(point.value),
                        value: point.value,
                        label,
                        dashed: s.dashed === true || point.dashed === true,
                        gapBefore: idx > 0 && !s.data.some((d) => d.label === labels[idx - 1]),
                    }];
                });
                const runs: (typeof points)[] = [];
                for (const p of points) {
                    if (runs.length === 0 || p.gapBefore) runs.push([p]);
                    else runs[runs.length - 1].push(p);
                }
                let linePath = "";
                let dashedPath = "";
                for (const run of runs) {
                    for (let i = 1; i < run.length; i++) {
                        const seg = `M ${run[i - 1].x} ${run[i - 1].y} L ${run[i].x} ${run[i].y} `;
                        if (run[i].dashed) dashedPath += seg;
                        else linePath += seg;
                    }
                }
                const areaPath = runs
                    .map((run) => `${run.map((p, i) => `${i === 0 ? "M" : "L"} ${p.x} ${p.y}`).join(" ")} L ${run[run.length - 1].x} ${padding.top + chartHeight} L ${run[0].x} ${padding.top + chartHeight} Z`)
                    .join(" ");
                return (
                    <g key={s.name}>
                        {fill && (
                            <path
                                d={areaPath}
                                fill={color}
                                opacity={series.length > 1 ? 0.08 : 0.1}
                            />
                        )}
                        {linePath && (
                            <path
                                d={linePath}
                                fill="none"
                                stroke={color}
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                            />
                        )}
                        {dashedPath && (
                            <path
                                data-chart-dashed=""
                                d={dashedPath}
                                fill="none"
                                stroke={color}
                                strokeWidth="2"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                strokeDasharray="6 4"
                            />
                        )}
                        {points.map((p, idx) => (
                            <g key={idx}>
                                <circle
                                    cx={p.x}
                                    cy={p.y}
                                    r="4"
                                    fill="var(--color-card)"
                                    stroke={color}
                                    strokeWidth="2"
                                    className={cn("cursor-pointer", FOCUS_SVG)}
                                    {...pressableProps<SVGCircleElement>(
                                        onPointClick
                                            ? () => onPointClick({ label: p.label, value: p.value, color }, s.name)
                                            : undefined,
                                    )}
                                    {...(onPointClick ? { "aria-label": pointName(p.label, s.name, p.value) } : undefined)}
                                />
                                {(showValues || labels.length === 1) && series.length === 1 && (
                                    <text
                                        x={p.x}
                                        y={p.y - 10}
                                        textAnchor="middle"
                                        fill="var(--color-foreground)"
                                        fontSize="10"
                                        fontWeight="500"
                                    >
                                        {formatValue(p.value, "number", { locale: formatLocale })}
                                    </text>
                                )}
                            </g>
                        ))}
                    </g>
                );
            })}
            {valueTicks.map((v) => (
                <text
                    key={`tick-${v}`}
                    x={padding.left - 6}
                    y={yFor(v) + 3}
                    textAnchor="end"
                    fill="var(--color-muted-foreground)"
                    fontSize="9"
                >
                    {formatValue(v, "number", { locale: formatLocale })}
                </text>
            ))}
            {labels.map((label, idx) => idx % step === 0 && (
                <text
                    key={label}
                    x={xFor(idx)}
                    y={height - 8}
                    textAnchor={labelAnchor(shownLabels[idx], xFor(idx), width, 6)}
                    fill="var(--color-muted-foreground)"
                    fontSize="9"
                >
                    {shownLabels[idx]}
                </text>
            ))}
        </svg>
        </div>
    );
};

/** Scatter renderer — raw X/Y points, optional size. */
const ScatterChart: React.FC<{
    data: readonly ChartScatterPoint[];
    height: number;
    onPointClick?: (point: ChartSeriesPoint, seriesName: string) => void;
}> = ({ data, height, onPointClick }) => {
    const formatLocale = useFormatLocale();
    const axisNumber = new Intl.NumberFormat(formatLocale, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
    const width = 400;
    const padding = { top: 20, right: 20, bottom: 30, left: 40 };
    const chartWidth = width - padding.left - padding.right;
    const chartHeight = height - padding.top - padding.bottom;

    const { minX, maxX, minY, maxY } = useMemo(() => {
        if (data.length === 0) {
            return { minX: 0, maxX: 1, minY: 0, maxY: 1 };
        }
        let mnX = data[0].x;
        let mxX = data[0].x;
        let mnY = data[0].y;
        let mxY = data[0].y;
        for (const p of data) {
            if (p.x < mnX) mnX = p.x;
            if (p.x > mxX) mxX = p.x;
            if (p.y < mnY) mnY = p.y;
            if (p.y > mxY) mxY = p.y;
        }
        return { minX: mnX, maxX: mxX, minY: mnY, maxY: mxY };
    }, [data]);

    const rangeX = maxX - minX || 1;
    const rangeY = maxY - minY || 1;

    return (
        <svg
            width="100%"
            height={height}
            viewBox={`0 0 ${width} ${height}`}
            preserveAspectRatio="xMidYMid meet"
        >
            {[0, 0.25, 0.5, 0.75, 1].map((frac) => {
                const y = padding.top + chartHeight * (1 - frac);
                return (
                    <line
                        key={frac}
                        x1={padding.left}
                        y1={y}
                        x2={width - padding.right}
                        y2={y}
                        stroke="var(--color-border)"
                        strokeDasharray="4 4"
                        opacity={0.5}
                    />
                );
            })}
            {data.map((p, idx) => {
                const cx = padding.left + ((p.x - minX) / rangeX) * chartWidth;
                const cy =
                    padding.top + chartHeight - ((p.y - minY) / rangeY) * chartHeight;
                const r = p.size ?? 5;
                const color = p.color || CHART_COLORS[idx % CHART_COLORS.length];
                return (
                    <circle
                        key={idx}
                        cx={cx}
                        cy={cy}
                        r={r}
                        fill={color}
                        opacity={0.7}
                        className={cn("cursor-pointer hover:opacity-100", FOCUS_SVG)}
                        {...pressableProps<SVGCircleElement>(
                            onPointClick
                                ? () => onPointClick({ label: p.label ?? `(${p.x}, ${p.y})`, value: p.y, color }, "default")
                                : undefined,
                        )}
                        {...(onPointClick ? { "aria-label": pointName(p.label ?? `(${p.x}, ${p.y})`, "default", p.y) } : undefined)}
                    >
                        <title>{p.label ?? `(${p.x}, ${p.y})`}</title>
                    </circle>
                );
            })}
            <text
                x={padding.left}
                y={height - 8}
                fill="var(--color-muted-foreground)"
                fontSize="9"
            >
                {axisNumber.format(minX)}
            </text>
            <text
                x={width - padding.right}
                y={height - 8}
                textAnchor="end"
                fill="var(--color-muted-foreground)"
                fontSize="9"
            >
                {axisNumber.format(maxX)}
            </text>
        </svg>
    );
};

const LOOK_FROM_CHART_TYPE: Record<ChartType, ChartLook> = {
    bar: "bar-vertical",
    line: "line",
    pie: "pie",
    area: "area",
    donut: "donut",
    scatter: "scatter",
    histogram: "histogram",
};

export const Chart: React.FC<ChartProps> = ({
    title,
    subtitle,
    chartType,
    look,
    series,
    referenceLine,
    data: simpleData,
    scatterData,
    xAxisLabel,
    yAxisLabel,
    height = 200,
    showLegend = true,
    showValues = false,
    stack = "none",
    timeAxis = false,
    period,
    drillEvent,
    actions,
    isLoading = false,
    skeleton = 'card',
    error,
    className,
    surface = 'auto',
    emptyIcon,
    emptyTitle,
    emptyDescription,
    emptyAction,
    ...rest
}) => {
    const contentSurface = useContentSurface(surface);
    const resolvedLook: ChartLook =
        look ?? (chartType ? LOOK_FROM_CHART_TYPE[chartType] : "bar-vertical");
    const cartesian = resolvedLook !== "pie" && resolvedLook !== "donut";
    const eventBus = useEventBus();
    const { t } = useTranslate();

    const navStack = useNavStack();
    const handleAction = useCallback(
        (action: ChartAction) => {
            if (action.navigatesTo) {
                navStack.goTo(action.navigatesTo);
            }
            if (action.event) {
                eventBus.emit(`UI:${action.event}`, {});
            }
        },
        [eventBus, navStack],
    );

    const handlePointClick = useCallback(
        (point: ChartSeriesPoint, seriesName: string) => {
            if (drillEvent) {
                eventBus.emit(`UI:${drillEvent}`, {
                    label: point.label,
                    value: point.value,
                    ...(seriesName === "default" ? {} : { seriesLabel: seriesName }),
                });
            }
        },
        [drillEvent, eventBus],
    );

    const normalizedSeries = useMemo<readonly ChartSeries[]>(() => {
        if (series && series.length > 0) return series;
        if (simpleData) return [{ name: "default", data: simpleData }];
        return [];
    }, [simpleData, series]);

    const firstSeriesData = normalizedSeries[0]?.data ?? [];
    const hasContent =
        resolvedLook === "scatter"
            ? (scatterData?.length ?? 0) > 0
            : normalizedSeries.some((s) => s.data.length > 0);

    if (isLoading && simpleData === undefined && series === undefined) {
        if (!(title || subtitle) || shapeOfSpec(skeleton) === null) {
            return <Skeleton spec={skeleton} className={className} />;
        }
        return contentSurface.provide(
            <Box {...domPassthrough(rest)} className={cn(contentSurface.className, "p-6 rounded-container", className)}>
                <VStack gap="md">
                    <VStack gap="xs">
                        {title && <Typography variant="h5">{title}</Typography>}
                        {subtitle && <Typography variant="small" color="secondary">{subtitle}</Typography>}
                    </VStack>
                    <Skeleton spec={skeleton} />
                </VStack>
            </Box>,
        );
    }

    if (error) {
        return (
            <ErrorState
                title={t('display.chartError')}
                message={error.message}
                className={className}
            />
        );
    }

    if (!hasContent) {
        return (
            <EmptyState
                icon={emptyIcon}
                title={emptyTitle || t('empty.noData')}
                description={emptyDescription}
                actionLabel={emptyAction?.label}
                actionEvent={emptyAction?.event}
                className={className}
            />
        );
    }

    return contentSurface.provide(
        <Box role="group" aria-label={rest['aria-label'] ?? t('aria.chart')} className={cn(contentSurface.className, "p-6 rounded-container", className)} {...domPassthrough(rest)}>
            <VStack gap="md">
                {(title || subtitle || (actions && actions.length > 0)) && (
                    <HStack justify="between" align="start">
                        <VStack gap="xs">
                            {title && (
                                <Typography variant="h5">
                                    {title}
                                </Typography>
                            )}
                            {subtitle && (
                                <Typography variant="small" color="secondary">
                                    {subtitle}
                                </Typography>
                            )}
                        </VStack>
                        {actions && actions.length > 0 && (
                            <HStack gap="xs">
                                {actions.map((action, idx) => (
                                    <Badge
                                        key={idx}
                                        variant="default"
                                        className="cursor-pointer hover:opacity-80 transition-opacity"
                                        onClick={() => handleAction(action)}
                                    >
                                        {action.label}
                                    </Badge>
                                ))}
                            </HStack>
                        )}
                    </HStack>
                )}

                <HStack gap="xs" align="stretch" className="w-full">
                {cartesian && yAxisLabel && (
                    <Box className="flex items-center justify-center" style={{ writingMode: "vertical-rl", transform: "rotate(180deg)" }}>
                        <Typography variant="caption" color="muted">{yAxisLabel}</Typography>
                    </Box>
                )}
                <Box className="min-w-0 flex-1">
                    {resolvedLook === "bar-vertical" && (
                        <BarChart
                            series={normalizedSeries}
                            height={height}
                            showValues={showValues}
                            stack={stack}
                            timeAxis={timeAxis}
                            period={period}
                            referenceLine={referenceLine}
                            onPointClick={drillEvent ? handlePointClick : undefined}
                        />
                    )}
                    {resolvedLook === "bar-horizontal" && (
                        <BarChart
                            series={normalizedSeries}
                            height={height}
                            showValues={showValues}
                            stack={stack}
                            timeAxis={timeAxis}
                            period={period}
                            horizontal
                            referenceLine={referenceLine}
                            onPointClick={drillEvent ? handlePointClick : undefined}
                        />
                    )}
                    {resolvedLook === "histogram" && (
                        <BarChart
                            series={normalizedSeries}
                            height={height}
                            showValues={showValues}
                            stack="none"
                            timeAxis={false}
                            histogram
                            onPointClick={drillEvent ? handlePointClick : undefined}
                        />
                    )}
                    {resolvedLook === "line" && (
                        <LineChart
                            series={normalizedSeries}
                            height={height}
                            showValues={showValues}
                            timeAxis={timeAxis}
                            period={period}
                            onPointClick={drillEvent ? handlePointClick : undefined}
                        />
                    )}
                    {resolvedLook === "area" && (
                        <LineChart
                            series={normalizedSeries}
                            height={height}
                            showValues={showValues}
                            timeAxis={timeAxis}
                            period={period}
                            fill
                            onPointClick={drillEvent ? handlePointClick : undefined}
                        />
                    )}
                    {resolvedLook === "pie" && (
                        <PieChart
                            data={firstSeriesData}
                            height={height}
                            showValues={showLegend}
                            onPointClick={drillEvent ? handlePointClick : undefined}
                        />
                    )}
                    {resolvedLook === "donut" && (
                        <PieChart
                            data={firstSeriesData}
                            height={height}
                            showValues={showLegend}
                            donut
                            onPointClick={drillEvent ? handlePointClick : undefined}
                        />
                    )}
                    {resolvedLook === "scatter" && (
                        <ScatterChart
                            data={scatterData ?? []}
                            height={height}
                            onPointClick={drillEvent ? handlePointClick : undefined}
                        />
                    )}
                </Box>
                </HStack>
                {cartesian && xAxisLabel && (
                    <Typography variant="caption" color="muted" align="center" className="w-full">{xAxisLabel}</Typography>
                )}

                {showLegend && normalizedSeries.length > 1 && (
                    <HStack gap="md" justify="center" wrap>
                        {normalizedSeries.map((s, idx) => (
                            <HStack key={idx} gap="xs" align="center">
                                <Box
                                    className="w-3 h-3 rounded-full flex-shrink-0"
                                    style={{ backgroundColor: seriesColor(s, idx) }}
                                />
                                <Typography variant="caption" color="secondary">
                                    {s.name}
                                </Typography>
                            </HStack>
                        ))}
                    </HStack>
                )}
            </VStack>
        </Box>,
    );
};

Chart.displayName = "Chart";
